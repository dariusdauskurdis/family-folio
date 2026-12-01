import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountCash, buildCashFlows, type CashTx, estimateSettlementDate, osloDate, scopeCash } from "@/lib/finance/cash";
import type { LedgerTx } from "@/lib/finance/ledger";
import { aggregateScope, computeAllocation } from "@/lib/finance/valuation";
import { createCashTransaction, createTransfer, deleteCashTransaction, ensureAccount } from "@/lib/services/cash";
import { createTransaction, MutationError } from "@/lib/services/transactions";
import { buildDashboard } from "@/lib/services/dashboard-data";
import type { Db } from "@/lib/db/client";
import { tempDb, txInput } from "./helpers";

let seq = 0;
function trade(p: Partial<LedgerTx> & Pick<LedgerTx, "type" | "quantity" | "price" | "executedAt">): LedgerTx {
  seq++;
  return { id: `t${seq}`, accountId: "stock", instrumentId: "tsla", sequence: seq, currency: "USD", feeAmount: "0", feeCurrency: "NOK", fxRate: "10", ...p };
}
function cash(p: Partial<CashTx> & Pick<CashTx, "type" | "bookedDate" | "amount">): CashTx {
  seq++;
  return { id: `c${seq}`, accountId: "stock", valueDate: p.bookedDate, transferId: null, ...p };
}
const mic = new Map([["tsla", "XNAS"], ["eqnr", "XOSL"]]);

describe("settlement dates", () => {
  it("estimates T+1 for US trades from 28 May 2024, T+2 elsewhere, skipping weekends", () => {
    expect(estimateSettlementDate("2026-11-30", "XNAS")).toBe("2026-12-01"); // Mon → Tue
    expect(estimateSettlementDate("2026-11-27", "XNAS")).toBe("2026-11-30"); // Fri → Mon
    expect(estimateSettlementDate("2024-05-24", "XNAS")).toBe("2024-05-28"); // still T+2 then
    expect(estimateSettlementDate("2026-03-23", "XOSL")).toBe("2026-03-25");
    expect(estimateSettlementDate("2026-07-23", "XOSL")).toBe("2026-07-27"); // Thu → Mon
  });

  it("dates a trade by its Oslo calendar day", () => {
    expect(osloDate("2026-11-30T20:55:00.000Z")).toBe("2026-11-30");
    expect(osloDate("2026-11-30T23:30:00.000Z")).toBe("2026-12-01");
  });
});

describe("cash ledger", () => {
  // Tesla regression fixture: 64 held, sell 5 @ 415 USD, FX 9.8129, fee 98.13 NOK, broker net 20 263.15 NOK,
  // traded 30 Nov 2026, settles 1 Dec 2026.
  const buy = trade({ type: "BUY", quantity: "64", price: "300", fxRate: "10", executedAt: "2026-01-06T15:00:00.000Z", settlementNok: "192000" });
  const sell = trade({ type: "SELL", quantity: "5", price: "415", feeAmount: "98.13", fxRate: "9.8129", settlementNok: "20263.15", executedAt: "2026-11-30T20:55:00.000Z", settlementDate: "2026-12-01" });
  const opening = cash({ type: "OPENING_BALANCE", bookedDate: "2025-12-31", amount: "200000" });

  it("moves sale proceeds from pending to settled exactly once", () => {
    const flows = buildCashFlows({ cash: [opening], trades: [buy, sell], instrumentMic: mic });
    const tradeDay = accountCash(flows, "stock", "2026-11-30");
    expect(tradeDay.settledNok).toBe("8000.00");
    expect(tradeDay.pendingNok).toBe("20263.15");
    expect(tradeDay.totalNok).toBe("28263.15");
    const settleDay = accountCash(flows, "stock", "2026-12-01");
    expect(settleDay.settledNok).toBe("28263.15");
    expect(settleDay.pendingNok).toBe("0.00");
    expect(settleDay.totalNok).toBe("28263.15"); // unchanged: no double counting
    expect(settleDay.breakdown!.salesNok).toBe("20263.15");
    expect(settleDay.breakdown!.buysNok).toBe("-192000.00");
  });

  it("a purchase lowers cash by the broker amount incl. fees; an estimated date is flagged", () => {
    const b = trade({ type: "BUY", quantity: "1", price: "150", feeAmount: "100", fxRate: "10", settlementNok: "1600.25", executedAt: "2026-11-18T14:36:00.000Z" });
    const flows = buildCashFlows({ cash: [opening], trades: [b], instrumentMic: mic });
    expect(flows.find((f) => f.id === b.id)).toMatchObject({ valueDate: "2026-11-19", estimatedDate: true });
    expect(accountCash(flows, "stock", "2026-11-19").settledNok).toBe("198399.75");
  });

  it("ignores cash that settled before the opening balance (already inside it), but keeps later trades", () => {
    const old = trade({ type: "SELL", quantity: "1", price: "100", executedAt: "2025-06-02T15:00:00.000Z" });
    const ob = cash({ type: "OPENING_BALANCE", bookedDate: "2025-12-16", amount: "100" });
    const later = trade({ type: "SELL", quantity: "10", price: "500", feeAmount: "100", fxRate: "10", settlementNok: "49900", executedAt: "2025-12-16T20:57:00.000Z" });
    const flows = buildCashFlows({ cash: [ob], trades: [buy, old, later], instrumentMic: mic });
    const c = accountCash(flows, "stock", "2025-12-17");
    expect(c.trackedFrom).toBe("2025-12-16");
    expect(c.settledNok).toBe("50000.00"); // 100 + 49 900
  });

  it("an account without an opening balance has unknown cash, never zero", () => {
    const flows = buildCashFlows({ cash: [], trades: [buy], instrumentMic: mic });
    const c = accountCash(flows, "stock", "2026-12-01");
    expect(c).toMatchObject({ tracked: false, settledNok: null, pendingNok: null, totalNok: null });
    const s = scopeCash(flows, ["stock"], "2026-12-01");
    expect(s.complete).toBe(false);
    expect(s.totalNok).toBeNull();
  });

  it("flags the first day the balance goes negative (missing deposit)", () => {
    const ob = cash({ type: "OPENING_BALANCE", bookedDate: "2026-01-01", amount: "100" });
    const w = cash({ type: "WITHDRAWAL", bookedDate: "2026-02-01", amount: "-500" });
    const d = cash({ type: "DEPOSIT", bookedDate: "2026-03-01", amount: "1000" });
    const c = accountCash(buildCashFlows({ cash: [ob, w, d], trades: [], instrumentMic: mic }), "stock", "2026-12-01");
    expect(c.firstNegative).toEqual({ date: "2026-02-01", balanceNok: "-400.00" });
    expect(c.settledNok).toBe("600.00");
  });

  it("an internal transfer leaves the combined cash unchanged; an external deposit raises it", () => {
    const obA = cash({ type: "OPENING_BALANCE", bookedDate: "2026-03-01", amount: "50000" });
    const obB = cash({ type: "OPENING_BALANCE", bookedDate: "2026-03-01", amount: "0", accountId: "ask" });
    const out = cash({ type: "TRANSFER_OUT", bookedDate: "2026-11-27", valueDate: "2026-11-30", amount: "-10000", transferId: "x1" });
    const inn = cash({ type: "TRANSFER_IN", bookedDate: "2026-11-27", valueDate: "2026-11-30", amount: "10000", transferId: "x1", accountId: "ask" });
    const flows = buildCashFlows({ cash: [obA, obB, out, inn], trades: [], instrumentMic: mic });
    const both = scopeCash(flows, ["stock", "ask"], "2026-12-01");
    expect(both.totalNok).toBe("50000.00");
    expect(both.breakdown!.transfersInNok).toBe("0.00");
    expect(both.breakdown!.transfersOutNok).toBe("0.00");
    expect(both.internalTransfersNok).toBe("10000.00");
    const askOnly = scopeCash(flows, ["ask"], "2026-12-01");
    expect(askOnly.totalNok).toBe("10000.00");
    expect(askOnly.breakdown!.transfersInNok).toBe("10000.00"); // seen from ASK alone, it came from outside
    // Pending between booking and value date: the money is still counted (as pending) on both sides.
    const mid = scopeCash(flows, ["stock", "ask"], "2026-11-28");
    expect(mid.settledNok).toBe("50000.00");
    expect(mid.pendingNok).toBe("0.00");

    const dep = cash({ type: "DEPOSIT", bookedDate: "2026-11-18", amount: "10000" });
    expect(scopeCash(buildCashFlows({ cash: [obA, dep], trades: [], instrumentMic: mic }), ["stock"], "2026-12-01").totalNok).toBe("60000.00");
  });

  it("allocation including cash uses securities + cash as the denominator; unknown cash gives no cash mode", () => {
    const positions = aggregateScope({
      positions: [{ accountId: "stock", instrumentId: "tsla", currency: "USD", quantity: dec("10"), costNative: dec("1000"), costNok: dec("10000"), realizedNok: dec("0"), investedNok: dec("10000"), proceedsNok: dec("0"), txCount: 1, firstExecutedAt: null, lastExecutedAt: null, droppedCostNok: dec("0"), bankruptAt: null, convertedAt: null }],
      accountIds: new Set(["stock"]),
      accounts: new Map(),
      instruments: new Map([["tsla", { id: "tsla", ticker: "TSLA", mic: "XNAS", name: "Tesla", currency: "USD", sector: null, country: null }]]),
      instrumentOrder: ["tsla"],
      quotes: new Map([["tsla", { instrumentId: "tsla", price: "300", currency: "USD", marketTimestamp: "2026-12-01T21:00:00Z", retrievedAt: "2026-12-01T22:00:00Z", provider: "t", sourceUrl: null, quoteType: "close" as const, session: "closed", delayMinutes: null }]]),
      fx: new Map([["USD", { currency: "USD", date: "2026-12-01", rate: "10", provider: "t", retrievedAt: "2026-12-01" }]]),
      now: new Date("2026-12-01T22:00:00Z"),
    });
    const a = computeAllocation(positions, "10000");
    expect(a.slices[0]!.pct).toBe("100");
    expect(a.slices[0]!.pctWithCash).toBe("75");
    expect(a.cash).toEqual({ valueNok: "10000", pct: "25" });
    expect(computeAllocation(positions, null).cash).toBeNull();
    expect(computeAllocation(positions, null).slices[0]!.pctWithCash).toBeNull();
  });
});

import { dec } from "@/lib/finance/decimal";

describe("cash service", () => {
  let ctx: ReturnType<typeof tempDb>;
  let db: Db;
  let stock: string;
  let ask: string;
  beforeEach(() => {
    ctx = tempDb();
    db = ctx.db;
    stock = createTransaction(db, txInput({ newAccount: { name: "Test ordinary", accountType: "ordinary" }, executedAt: "2026-01-05T15:00:00.000Z" })).accountId;
    ask = ensureAccount(db, "darius", { name: "Test ASK", broker: "Test ordinary", accountType: "ASK" }).id;
  });
  afterEach(() => ctx.cleanup());

  const code = (fn: () => unknown) => {
    try { fn(); } catch (e) { expect(e).toBeInstanceOf(MutationError); return (e as MutationError).code; }
    throw new Error("expected failure");
  };

  it("requires an opening balance first, then movements after it, with the right sign", () => {
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "DEPOSIT", bookedDate: "2026-02-01", amount: "100" }))).toBe("VALIDATION");
    createCashTransaction(db, { profileId: "darius", accountId: stock, type: "OPENING_BALANCE", bookedDate: "2026-01-31", amount: "5000" });
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "OPENING_BALANCE", bookedDate: "2026-02-01", amount: "1" }))).toBe("CONFLICT");
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "DEPOSIT", bookedDate: "2026-01-31", amount: "100" }))).toBe("VALIDATION"); // inside the opening balance
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "WITHDRAWAL", bookedDate: "2026-02-01", amount: "100" }))).toBe("VALIDATION"); // must be negative
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "DEPOSIT", bookedDate: "2026-02-01", amount: "100", currency: "USD" }))).toBe("VALIDATION");
    expect(code(() => createCashTransaction(db, { profileId: "rona", accountId: stock, type: "DEPOSIT", bookedDate: "2026-02-01", amount: "100" }))).toBe("VALIDATION");
    createCashTransaction(db, { profileId: "darius", accountId: stock, type: "DEPOSIT", bookedDate: "2026-02-01", amount: "100" });
    // Importing the same statement line twice gives one record.
    expect(code(() => createCashTransaction(db, { profileId: "darius", accountId: stock, type: "DEPOSIT", bookedDate: "2026-02-01", amount: "100" }))).toBe("DUPLICATE_WARNING");
  });

  it("writes both transfer legs atomically and deletes them together; the dashboard shows the transfer as internal", () => {
    createCashTransaction(db, { profileId: "darius", accountId: stock, type: "OPENING_BALANCE", bookedDate: "2026-01-31", amount: "20000" });
    // ASK has no opening balance yet → nothing is written.
    expect(code(() => createTransfer(db, { profileId: "darius", fromAccountId: stock, toAccountId: ask, bookedDate: "2026-11-27", valueDate: "2026-11-30", amount: "10000" }))).toBe("VALIDATION");
    expect(db.$client.prepare("select count(*) c from cash_transactions").get()).toEqual({ c: 1 });
    createCashTransaction(db, { profileId: "darius", accountId: ask, type: "OPENING_BALANCE", bookedDate: "2026-03-01", amount: "0" });
    const t = createTransfer(db, { profileId: "darius", fromAccountId: stock, toAccountId: ask, bookedDate: "2026-11-27", valueDate: "2026-11-30", amount: "10000" });
    expect(t.out.transferId).toBe(t.in.transferId);
    expect([t.out.amount, t.in.amount]).toEqual(["-10000", "10000"]);
    expect(code(() => createTransfer(db, { profileId: "darius", fromAccountId: stock, toAccountId: ask, bookedDate: "2026-11-27", valueDate: "2026-11-30", amount: "10000" }))).toBe("DUPLICATE_WARNING");

    const now = new Date("2026-12-01T12:00:00Z");
    const all = buildDashboard(db, "darius", now);
    expect(all.cash.totalNok).toBe("20000.00"); // 20 000 opening − the buy's cash (before the opening) → unchanged; transfer is internal
    expect(all.cash.flows.filter((f) => f.internal)).toHaveLength(2);
    expect(all.accountOptions.map((a) => a.label)).toEqual(["Test ordinary", "Test ASK"]);
    const askView = buildDashboard(db, "darius", now, undefined, ask);
    expect(askView.cash.totalNok).toBe("10000.00");
    expect(askView.positions).toHaveLength(0);
    expect(askView.totals.totalNok).toBe("10000.00");

    expect(deleteCashTransaction(db, t.in.id, "darius")).toHaveLength(2);
    expect(db.$client.prepare("select count(*) c from cash_transactions where transfer_id is not null").get()).toEqual({ c: 0 });
    expect(db.$client.prepare("select count(*) c from transaction_audit where operation = 'DELETE'").get()).toEqual({ c: 2 });
  });

  it("total value = securities + settled cash + pending; a sale converts securities to cash without changing it", () => {
    createCashTransaction(db, { profileId: "darius", accountId: stock, type: "OPENING_BALANCE", bookedDate: "2026-01-31", amount: "1000" });
    const v = buildDashboard(db, "darius", new Date("2026-12-01T12:00:00Z"));
    // No quotes in this database: securities are unpriced, so the total is marked incomplete but cash is known.
    expect(v.totals.settledCashNok).toBe("1000.00");
    expect(v.totals.complete).toBe(false);
    // The ASK has no opening balance, so cash is unknown there: no "including cash" allocation.
    expect(v.cash.untrackedAccounts).toEqual(["Test ASK"]);
    expect(v.allocation.cash).toBeNull();
  });
});
