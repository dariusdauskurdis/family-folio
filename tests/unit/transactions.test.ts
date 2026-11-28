import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditFor, createTransaction, deleteTransaction, MutationError, updateTransaction } from "@/lib/services/transactions";
import { tempDb, txInput } from "./helpers";
import type { Db } from "@/lib/db/client";
import { transactions } from "@/lib/db/schema";

let ctx: ReturnType<typeof tempDb>;
let db: Db;
beforeEach(() => { ctx = tempDb(); db = ctx.db; });
afterEach(() => ctx.cleanup());

function expectError(fn: () => unknown, code: string) {
  try { fn(); } catch (e) { expect(e).toBeInstanceOf(MutationError); expect((e as MutationError).code).toBe(code); return e as MutationError; }
  throw new Error("expected failure");
}

describe("transaction service", () => {
  it("seeds only the two profiles and no financial data", () => {
    expect(db.$client.prepare("select id from profiles order by id").all()).toEqual([{ id: "darius" }, { id: "rona" }]);
    for (const t of ["accounts", "instruments", "transactions", "quotes", "news", "events"]) {
      expect(db.$client.prepare(`select count(*) c from ${t}`).get()).toEqual({ c: 0 });
    }
    expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.$client.pragma("journal_mode", { simple: true })).toBe("wal");
  });

  it("creates account + instrument + transaction atomically with audit", () => {
    const t = createTransaction(db, txInput());
    expect(t.sequence).toBe(1);
    expect(auditFor(db, t.id).map((a) => a.operation)).toEqual(["CREATE"]);
  });

  it("validates on the server", () => {
    expectError(() => createTransaction(db, txInput({ quantity: "-1" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ price: "0" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ feeAmount: "-1" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ executedAt: "2999-01-01T00:00:00Z" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ currency: "EUR", feeCurrency: "EUR" })), "VALIDATION"); // currency mismatch with instrument
    expectError(() => createTransaction(db, txInput({ fxSource: "base" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ profileId: "family" })), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ quantity: "1e3" })), "VALIDATION");
    expect(db.select().from(transactions).all()).toHaveLength(0);
  });

  it("rejects oversell atomically, including the new account/instrument it would have created", () => {
    expectError(() => createTransaction(db, txInput({ type: "SELL", newAccount: { name: "Other", accountType: "ASK" } })), "LEDGER");
    expect(db.$client.prepare("select count(*) c from accounts").get()).toEqual({ c: 0 });
    expect(db.$client.prepare("select count(*) c from instruments").get()).toEqual({ c: 0 });
  });

  it("rejects a backdated edit that would oversell, and audit history covers updates and deletes", () => {
    const buy = createTransaction(db, txInput());
    const base = { accountId: buy.accountId, instrumentId: buy.instrumentId, newAccount: undefined, newInstrument: undefined };
    const sell = createTransaction(db, txInput({ ...base, type: "SELL", quantity: "4", executedAt: "2026-02-01T10:00:00Z", feeAmount: "2", fxRate: "11", price: "120" }));
    // Move the sell before the buy → oversell
    expectError(() => updateTransaction(db, sell.id, txInput({ ...base, type: "SELL", quantity: "4", executedAt: "2026-01-01T10:00:00Z", price: "120" })), "LEDGER");
    // Deleting the buy would leave the sell uncovered
    expectError(() => deleteTransaction(db, buy.id, "darius"), "LEDGER");
    // Rona cannot delete Darius' transactions
    expectError(() => deleteTransaction(db, sell.id, "rona"), "VALIDATION");
    updateTransaction(db, sell.id, txInput({ ...base, type: "SELL", quantity: "3", executedAt: "2026-02-01T10:00:00Z", price: "120" }));
    deleteTransaction(db, sell.id, "darius");
    expect(auditFor(db, sell.id).map((a) => a.operation)).toEqual(["CREATE", "UPDATE", "DELETE"]);
  });

  it("warns about duplicates without rejecting legitimate repeated trades", () => {
    const first = createTransaction(db, txInput({ brokerReference: "ABC-1" }));
    const base = { accountId: first.accountId, instrumentId: first.instrumentId, newAccount: undefined, newInstrument: undefined };
    const warn = expectError(() => createTransaction(db, txInput({ ...base, brokerReference: "ABC-1" })), "DUPLICATE_WARNING");
    expect(warn.status).toBe(409);
    expectError(() => createTransaction(db, txInput({ ...base })), "DUPLICATE_WARNING");
    const second = createTransaction(db, txInput({ ...base, confirmDuplicate: true }));
    expect(second.sequence).toBe(2);
  });

  it("keeps the same ticker on different exchanges as distinct instruments", () => {
    const a = createTransaction(db, txInput({ newInstrument: { ticker: "ASML", mic: "XNAS", name: "ASML ADR", currency: "USD" } }));
    const b = createTransaction(db, txInput({ newInstrument: { ticker: "ASML", mic: "XAMS", name: "ASML", currency: "EUR" }, currency: "EUR", feeCurrency: "EUR", accountId: a.accountId, newAccount: undefined }));
    expect(a.instrumentId).not.toBe(b.instrumentId);
  });

  it("requires NOK trades to use FX 1", () => {
    const nok = { newInstrument: { ticker: "EQNR", mic: "XOSL", name: "Equinor", currency: "NOK" }, currency: "NOK", feeCurrency: "NOK" };
    expectError(() => createTransaction(db, txInput({ ...nok, fxRate: "10", fxSource: "broker" })), "VALIDATION");
    expect(createTransaction(db, txInput({ ...nok, fxRate: "1", fxSource: "base" })).fxRate).toBe("1");
  });

  it("rejects an account that belongs to the other person", () => {
    const d = createTransaction(db, txInput());
    expectError(() => createTransaction(db, txInput({ profileId: "rona", accountId: d.accountId, newAccount: undefined })), "VALIDATION");
  });

  it("records a stock split so a later post-split sale is accepted", () => {
    const buy = createTransaction(db, txInput({ quantity: "20", price: "900" }));
    const ids = { accountId: buy.accountId, instrumentId: buy.instrumentId, newAccount: undefined, newInstrument: undefined };
    const split = { ...txInput(ids), type: "SPLIT", executedAt: "2026-02-01T12:00:00.000Z", quantity: "3", price: "1", feeAmount: "0", feeCurrency: "USD", fxRate: "1", fxSource: "base" };
    expectError(() => createTransaction(db, { ...split, feeAmount: "1" }), "VALIDATION");
    expectError(() => createTransaction(db, { ...split, fxRate: "10", fxSource: "broker" }), "VALIDATION");
    expectError(() => createTransaction(db, txInput({ ...ids, type: "SELL", executedAt: "2026-03-01T12:00:00.000Z", quantity: "60", price: "300" })), "LEDGER");
    createTransaction(db, split);
    const sell = createTransaction(db, txInput({ ...ids, type: "SELL", executedAt: "2026-03-01T12:00:00.000Z", quantity: "60", price: "300" }));
    expect(sell.type).toBe("SELL");
    expectError(() => deleteTransaction(db, db.select().from(transactions).all().find((t) => t.type === "SPLIT")!.id, "darius"), "LEDGER");
  });

  it("records a bankruptcy write-off through the normal validation and blocks a zero price on trades", () => {
    const buy = createTransaction(db, txInput({ quantity: "5", price: "100" }));
    const ids = { accountId: buy.accountId, instrumentId: buy.instrumentId, newAccount: undefined, newInstrument: undefined };
    const bust = { ...txInput(ids), type: "BANKRUPTCY", executedAt: "2026-02-01T22:59:00.000Z", quantity: "5", price: "0", feeAmount: "0", feeCurrency: "USD", fxRate: "1", fxSource: "base" };
    expectError(() => createTransaction(db, { ...bust, price: "1" }), "VALIDATION");
    expectError(() => createTransaction(db, { ...bust, fxRate: "10", fxSource: "broker" }), "VALIDATION");
    expectError(() => createTransaction(db, { ...bust, quantity: "4" }), "LEDGER");
    expectError(() => createTransaction(db, txInput({ ...ids, type: "SELL", executedAt: "2026-01-20T12:00:00.000Z", quantity: "1", price: "0" })), "VALIDATION");
    expect(createTransaction(db, bust).type).toBe("BANKRUPTCY");
    expectError(() => createTransaction(db, txInput({ ...ids, executedAt: "2026-03-01T12:00:00.000Z" })), "LEDGER");
  });
});
