/**
 * Transaction ledger mutations. The only module allowed to write `transactions`.
 * Every write runs inside one SQLite transaction: validate → write → audit, or nothing.
 */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { accounts, instruments, transactionAudit, transactions } from "../db/schema";
import { dec, decStr } from "../finance/decimal";
import { type LedgerTx, validateLedger } from "../finance/ledger";
import { type NewInstrumentInput, type ProfileId, type TransactionInput, newInstrumentSchema, transactionInputSchema, zodMessages } from "../validation";

export type TxRow = typeof transactions.$inferSelect;

export class MutationError extends Error {
  constructor(
    public readonly messages: string[],
    public readonly status: number = 400,
    public readonly code: "VALIDATION" | "NOT_FOUND" | "DUPLICATE_WARNING" | "LEDGER" | "CONFLICT" = "VALIDATION",
  ) {
    super(messages.join("; "));
    this.name = "MutationError";
  }
}

export function toLedgerTx(r: TxRow): LedgerTx {
  return {
    id: r.id,
    accountId: r.accountId,
    instrumentId: r.instrumentId,
    type: r.type,
    executedAt: r.executedAt,
    sequence: r.sequence,
    quantity: r.quantity,
    price: r.price,
    currency: r.currency,
    feeAmount: r.feeAmount,
    feeCurrency: r.feeCurrency,
    fxRate: r.fxRate,
    settlementNok: r.settlementNok,
    settlementDate: r.settlementDate,
  };
}

function nowIso() {
  return new Date().toISOString();
}

export function createInstrument(db: Db, raw: unknown) {
  const parsed = newInstrumentSchema.safeParse(raw);
  if (!parsed.success) throw new MutationError(zodMessages(parsed.error));
  return insertInstrument(db, parsed.data);
}

function insertInstrument(db: Db, v: NewInstrumentInput) {
  const existing = db.select().from(instruments).where(and(eq(instruments.ticker, v.ticker), eq(instruments.mic, v.mic))).get();
  if (existing) {
    if (existing.currency !== v.currency) {
      throw new MutationError([`${v.ticker} on ${v.mic} already exists with currency ${existing.currency}.`], 409, "CONFLICT");
    }
    return existing;
  }
  const row = { id: randomUUID(), ...v, isActive: true, createdAt: nowIso() };
  db.insert(instruments).values(row).run();
  return db.select().from(instruments).where(eq(instruments.id, row.id)).get()!;
}

function resolveAccount(db: Db, v: TransactionInput) {
  if (v.newAccount) {
    const dup = db.select().from(accounts).where(and(eq(accounts.profileId, v.profileId), eq(accounts.name, v.newAccount.name))).get();
    if (dup) return dup;
    const row = { id: randomUUID(), profileId: v.profileId, ...v.newAccount, createdAt: nowIso() };
    db.insert(accounts).values(row).run();
    return db.select().from(accounts).where(eq(accounts.id, row.id)).get()!;
  }
  const acc = db.select().from(accounts).where(eq(accounts.id, v.accountId!)).get();
  if (!acc) throw new MutationError(["Account not found."], 404, "NOT_FOUND");
  if (acc.profileId !== v.profileId) throw new MutationError(["Account belongs to another portfolio."], 403, "VALIDATION");
  return acc;
}

function resolveInstrument(db: Db, v: TransactionInput) {
  const inst = v.newInstrument
    ? insertInstrument(db, v.newInstrument)
    : db.select().from(instruments).where(eq(instruments.id, v.instrumentId!)).get();
  if (!inst) throw new MutationError(["Company not found."], 404, "NOT_FOUND");
  if (inst.currency !== v.currency) {
    throw new MutationError([`Execution currency ${v.currency} does not match ${inst.ticker} trading currency ${inst.currency}.`]);
  }
  return inst;
}

function ledgerFor(db: Db, accountId: string, instrumentId: string): TxRow[] {
  return db.select().from(transactions).where(and(eq(transactions.accountId, accountId), eq(transactions.instrumentId, instrumentId))).all();
}

function assertLedger(rows: LedgerTx[]) {
  const err = validateLedger(rows);
  if (err) throw new MutationError([err.message], 422, "LEDGER");
}

function nextSequence(db: Db): number {
  const r = db.select({ m: sql<number | null>`max(${transactions.sequence})` }).from(transactions).get();
  return (r?.m ?? 0) + 1;
}

function findDuplicates(db: Db, accountId: string, instrumentId: string, v: TransactionInput, excludeId?: string): string[] {
  const rows = db.select().from(transactions).where(eq(transactions.accountId, accountId)).all();
  const warnings: string[] = [];
  for (const r of rows) {
    if (r.id === excludeId) continue;
    if (v.brokerReference && r.brokerReference === v.brokerReference) {
      warnings.push(`A transaction with broker reference "${v.brokerReference}" already exists (${r.executedAt.slice(0, 10)}).`);
      continue;
    }
    if (
      r.instrumentId === instrumentId &&
      r.type === v.type &&
      r.executedAt.slice(0, 10) === v.executedAt.slice(0, 10) &&
      dec(r.quantity).equals(dec(v.quantity)) &&
      dec(r.price).equals(dec(v.price))
    ) {
      warnings.push(`A ${r.type} of ${r.quantity} at ${r.price} ${r.currency} on ${r.executedAt.slice(0, 10)} already exists in this account.`);
    }
  }
  return warnings;
}

function normalize(v: TransactionInput) {
  return {
    type: v.type,
    executedAt: new Date(v.executedAt).toISOString(),
    quantity: decStr(dec(v.quantity)),
    price: decStr(dec(v.price)),
    currency: v.currency,
    feeAmount: decStr(dec(v.feeAmount)),
    feeCurrency: v.feeCurrency,
    fxRate: decStr(dec(v.fxRate)),
    fxSource: v.fxSource,
    settlementNok: v.settlementNok != null ? decStr(dec(v.settlementNok)) : null,
    settlementDate: v.settlementDate ?? null,
    brokerReference: v.brokerReference,
    notes: v.notes,
  };
}

function parseInput(raw: unknown): TransactionInput {
  const parsed = transactionInputSchema.safeParse(raw);
  if (!parsed.success) throw new MutationError(zodMessages(parsed.error));
  return parsed.data;
}

export function createTransaction(db: Db, raw: unknown): TxRow {
  const v = parseInput(raw);
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const acc = resolveAccount(d, v);
    const inst = resolveInstrument(d, v);
    if (!v.confirmDuplicate) {
      const dups = findDuplicates(d, acc.id, inst.id, v);
      if (dups.length) throw new MutationError(dups, 409, "DUPLICATE_WARNING");
    }
    const ts = nowIso();
    const row: TxRow = {
      id: randomUUID(),
      accountId: acc.id,
      instrumentId: inst.id,
      sequence: nextSequence(d),
      ...normalize(v),
      createdAt: ts,
      updatedAt: ts,
    };
    assertLedger([...ledgerFor(d, acc.id, inst.id), row].map(toLedgerTx));
    d.insert(transactions).values(row).run();
    d.insert(transactionAudit).values({ transactionId: row.id, operation: "CREATE", previousValues: null, newValues: JSON.stringify(row), createdAt: ts }).run();
    return row;
  });
}

export function updateTransaction(db: Db, id: string, raw: unknown): TxRow {
  const v = parseInput(raw);
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const prev = d.select().from(transactions).where(eq(transactions.id, id)).get();
    if (!prev) throw new MutationError(["Transaction not found."], 404, "NOT_FOUND");
    const prevAcc = d.select().from(accounts).where(eq(accounts.id, prev.accountId)).get();
    if (prevAcc?.profileId !== v.profileId) throw new MutationError(["Transaction belongs to another portfolio."], 403);
    const acc = resolveAccount(d, v);
    const inst = resolveInstrument(d, v);
    if (!v.confirmDuplicate) {
      const dups = findDuplicates(d, acc.id, inst.id, v, id);
      if (dups.length) throw new MutationError(dups, 409, "DUPLICATE_WARNING");
    }
    const next: TxRow = { ...prev, accountId: acc.id, instrumentId: inst.id, ...normalize(v), updatedAt: nowIso() };
    // Validate the new ledger and, if the transaction moved, the ledger it left.
    assertLedger([...ledgerFor(d, acc.id, inst.id).filter((r) => r.id !== id), next].map(toLedgerTx));
    if (prev.accountId !== acc.id || prev.instrumentId !== inst.id) {
      assertLedger(ledgerFor(d, prev.accountId, prev.instrumentId).filter((r) => r.id !== id).map(toLedgerTx));
    }
    d.update(transactions).set(next).where(eq(transactions.id, id)).run();
    d.insert(transactionAudit).values({ transactionId: id, operation: "UPDATE", previousValues: JSON.stringify(prev), newValues: JSON.stringify(next), createdAt: next.updatedAt }).run();
    return next;
  });
}

export function deleteTransaction(db: Db, id: string, profileId: ProfileId): void {
  db.transaction((tx) => {
    const d = tx as unknown as Db;
    const prev = d.select().from(transactions).where(eq(transactions.id, id)).get();
    if (!prev) throw new MutationError(["Transaction not found."], 404, "NOT_FOUND");
    const acc = d.select().from(accounts).where(eq(accounts.id, prev.accountId)).get();
    if (acc?.profileId !== profileId) throw new MutationError(["Transaction belongs to another portfolio."], 403);
    assertLedger(ledgerFor(d, prev.accountId, prev.instrumentId).filter((r) => r.id !== id).map(toLedgerTx));
    d.delete(transactions).where(eq(transactions.id, id)).run();
    d.insert(transactionAudit).values({ transactionId: id, operation: "DELETE", previousValues: JSON.stringify(prev), newValues: null, createdAt: nowIso() }).run();
  });
}

export function auditFor(db: Db, transactionId: string) {
  return db.select().from(transactionAudit).where(eq(transactionAudit.transactionId, transactionId)).orderBy(transactionAudit.id).all();
}

/** Money fields of a stored transaction that may be corrected in place (from a contract note or the broker's records). */
export type TransactionPatch = Partial<{ price: string; feeAmount: string; fxRate: string; settlementNok: string | null; settlementDate: string | null }>;

/**
 * Corrects money fields of an existing transaction, e.g. a price the broker's website rounded, a settlement
 * amount back-filled from the contract note, or the carried cost of a CONVERT_IN after the old company's
 * cost changed. The account's ledger must stay valid; the previous row is kept in transaction_audit.
 * Returns the changed field names (empty when nothing differed).
 */
export function patchTransaction(db: Db, id: string, patch: TransactionPatch): string[] {
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const prev = d.select().from(transactions).where(eq(transactions.id, id)).get();
    if (!prev) throw new MutationError(["Transaction not found."], 404, "NOT_FOUND");
    const next: TxRow = { ...prev };
    const changed: string[] = [];
    for (const key of ["price", "feeAmount", "fxRate"] as const) {
      const v = patch[key];
      if (v === undefined) continue;
      const norm = decStr(dec(v));
      if (dec(norm).isNegative() || (key !== "feeAmount" && !dec(norm).greaterThan(0) && !(key === "price" && dec(prev.price).isZero()))) {
        throw new MutationError([`${key} must be ${key === "feeAmount" ? "zero or more" : "greater than zero"}.`]);
      }
      if (!dec(norm).equals(dec(prev[key]))) {
        next[key] = norm;
        changed.push(key);
      }
    }
    if (patch.settlementNok !== undefined) {
      const norm = patch.settlementNok === null ? null : decStr(dec(patch.settlementNok));
      if (norm !== null && prev.type !== "BUY" && prev.type !== "SELL" && prev.type !== "CASH_DISTRIBUTION") throw new MutationError(["Only a buy, a sell or a cash distribution has a settlement amount."]);
      if (norm !== null && !dec(norm).greaterThan(0)) throw new MutationError(["A settlement amount must be greater than zero."]);
      if (norm === null ? prev.settlementNok !== null : prev.settlementNok === null || !dec(prev.settlementNok).equals(dec(norm))) {
        next.settlementNok = norm;
        changed.push("settlementNok");
      }
    }
    if (patch.settlementDate !== undefined && patch.settlementDate !== prev.settlementDate) {
      const d = patch.settlementDate;
      if (d !== null && (prev.type !== "BUY" && prev.type !== "SELL")) throw new MutationError(["Only a buy or a sell has a settlement date."]);
      if (d !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < prev.executedAt.slice(0, 10))) throw new MutationError([`Settlement date ${d} must be YYYY-MM-DD and not before the trade.`]);
      next.settlementDate = d;
      changed.push("settlementDate");
    }
    if (!changed.length) return changed;
    next.updatedAt = nowIso();
    assertLedger(ledgerFor(d, prev.accountId, prev.instrumentId).map((r) => (r.id === id ? next : r)).map(toLedgerTx));
    d.update(transactions).set({ price: next.price, feeAmount: next.feeAmount, fxRate: next.fxRate, settlementNok: next.settlementNok, settlementDate: next.settlementDate, updatedAt: next.updatedAt }).where(eq(transactions.id, id)).run();
    d.insert(transactionAudit).values({ transactionId: id, operation: "UPDATE", previousValues: JSON.stringify(prev), newValues: JSON.stringify(next), createdAt: next.updatedAt }).run();
    return changed;
  });
}
