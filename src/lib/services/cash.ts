/**
 * Cash ledger mutations. The only module allowed to write `cash_transactions`.
 * Every write runs inside one SQLite transaction (validate → write → audit, or nothing) and is
 * recorded in transaction_audit like trades are. A transfer's two legs are written and removed together.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { accounts, cashTransactions, transactionAudit } from "../db/schema";
import { type CashTx } from "../finance/cash";
import { dec, decStr } from "../finance/decimal";
import { type AccountType, type ProfileId, accountTypeSchema, cashInputSchema, transferInputSchema, zodMessages } from "../validation";
import { MutationError } from "./transactions";

export type CashRow = typeof cashTransactions.$inferSelect;

function nowIso() {
  return new Date().toISOString();
}

export function toCashTx(r: CashRow): CashTx {
  return { id: r.id, accountId: r.accountId, type: r.type, bookedDate: r.bookedDate, valueDate: r.valueDate, amount: r.amount, transferId: r.transferId, reference: r.reference, notes: r.notes };
}

function ownAccount(db: Db, accountId: string, profileId?: ProfileId) {
  const acc = db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!acc) throw new MutationError(["Account not found."], 404, "NOT_FOUND");
  if (profileId && acc.profileId !== profileId) throw new MutationError(["Account belongs to another portfolio."], 403);
  if (acc.currency !== "NOK") throw new MutationError([`Cash for ${acc.currency} accounts is not supported yet.`]);
  return acc;
}

/**
 * The opening balance rule: one per account, and every other movement settles after it
 * (anything earlier is already inside the opening balance).
 */
function assertOpeningRule(db: Db, accountId: string, row: Pick<CashRow, "type" | "valueDate">) {
  const rows = db.select().from(cashTransactions).where(eq(cashTransactions.accountId, accountId)).all();
  const ob = rows.find((r) => r.type === "OPENING_BALANCE");
  if (row.type === "OPENING_BALANCE") {
    if (ob) throw new MutationError([`This account already has an opening balance (${ob.valueDate}).`], 409, "CONFLICT");
    const earlier = rows.find((r) => r.valueDate <= row.valueDate);
    if (earlier) throw new MutationError([`A ${earlier.type} on ${earlier.valueDate} is not after the opening balance date ${row.valueDate}.`]);
    return;
  }
  if (!ob) throw new MutationError(["Record the account's opening balance first: without it the cash balance is unknown."]);
  if (row.valueDate <= ob.valueDate) throw new MutationError([`A movement settling on ${row.valueDate} is already inside the opening balance of ${ob.valueDate}.`]);
}

function findDuplicate(db: Db, accountId: string, row: Pick<CashRow, "type" | "bookedDate" | "amount" | "reference">): CashRow | undefined {
  return db
    .select()
    .from(cashTransactions)
    .where(and(eq(cashTransactions.accountId, accountId), eq(cashTransactions.type, row.type), eq(cashTransactions.bookedDate, row.bookedDate)))
    .all()
    .find((r) => dec(r.amount).equals(dec(row.amount)) && (r.reference ?? null) === (row.reference ?? null));
}

function audit(db: Db, row: CashRow, operation: "CREATE" | "DELETE") {
  const json = JSON.stringify({ table: "cash_transactions", ...row });
  db.insert(transactionAudit).values({ transactionId: row.id, operation, previousValues: operation === "DELETE" ? json : null, newValues: operation === "CREATE" ? json : null, createdAt: nowIso() }).run();
}

export function createCashTransaction(db: Db, raw: unknown): CashRow {
  const parsed = cashInputSchema.safeParse(raw);
  if (!parsed.success) throw new MutationError(zodMessages(parsed.error));
  const v = parsed.data;
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    ownAccount(d, v.accountId, v.profileId);
    const row: CashRow = {
      id: randomUUID(),
      accountId: v.accountId,
      type: v.type,
      bookedDate: v.bookedDate,
      valueDate: v.valueDate ?? v.bookedDate,
      amount: decStr(dec(v.amount)),
      currency: v.currency,
      transferId: null,
      reference: v.reference,
      source: v.source,
      notes: v.notes,
      createdAt: nowIso(),
    };
    if (!v.confirmDuplicate) {
      const dup = findDuplicate(d, row.accountId, row);
      if (dup) throw new MutationError([`A ${dup.type} of ${dup.amount} NOK on ${dup.bookedDate} already exists in this account.`], 409, "DUPLICATE_WARNING");
    }
    assertOpeningRule(d, row.accountId, row);
    d.insert(cashTransactions).values(row).run();
    audit(d, row, "CREATE");
    return row;
  });
}

/** Writes a TRANSFER_OUT on the source and a TRANSFER_IN on the destination with one shared transferId. */
export function createTransfer(db: Db, raw: unknown): { out: CashRow; in: CashRow } {
  const parsed = transferInputSchema.safeParse(raw);
  if (!parsed.success) throw new MutationError(zodMessages(parsed.error));
  const v = parsed.data;
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    ownAccount(d, v.fromAccountId, v.profileId);
    ownAccount(d, v.toAccountId); // may belong to the other household member
    const transferId = randomUUID();
    const amount = decStr(dec(v.amount));
    const base = { bookedDate: v.bookedDate, valueDate: v.valueDate ?? v.bookedDate, currency: v.currency, transferId, reference: v.reference, source: v.source, notes: v.notes, createdAt: nowIso() };
    const out: CashRow = { ...base, id: randomUUID(), accountId: v.fromAccountId, type: "TRANSFER_OUT", amount: `-${amount}` };
    const inn: CashRow = { ...base, id: randomUUID(), accountId: v.toAccountId, type: "TRANSFER_IN", amount };
    for (const r of [out, inn]) {
      if (!v.confirmDuplicate && findDuplicate(d, r.accountId, r)) {
        throw new MutationError([`A transfer of ${amount} NOK on ${r.bookedDate} already exists.`], 409, "DUPLICATE_WARNING");
      }
    }
    for (const r of [out, inn]) assertOpeningRule(d, r.accountId, r);
    d.insert(cashTransactions).values([out, inn]).run();
    audit(d, out, "CREATE");
    audit(d, inn, "CREATE");
    return { out, in: inn };
  });
}

/** Deletes a cash movement (and the other leg of a transfer). The rows stay in transaction_audit. */
export function deleteCashTransaction(db: Db, id: string, profileId: ProfileId): CashRow[] {
  return db.transaction((tx) => {
    const d = tx as unknown as Db;
    const row = d.select().from(cashTransactions).where(eq(cashTransactions.id, id)).get();
    if (!row) throw new MutationError(["Cash movement not found."], 404, "NOT_FOUND");
    ownAccount(d, row.accountId, profileId);
    const rows = row.transferId ? d.select().from(cashTransactions).where(eq(cashTransactions.transferId, row.transferId)).all() : [row];
    if (row.type === "OPENING_BALANCE") {
      const others = d.select().from(cashTransactions).where(eq(cashTransactions.accountId, row.accountId)).all().filter((r) => r.id !== row.id);
      if (others.length) throw new MutationError(["Delete the account's other cash movements before its opening balance."], 409, "CONFLICT");
    }
    for (const r of rows) {
      d.delete(cashTransactions).where(eq(cashTransactions.id, r.id)).run();
      audit(d, r, "DELETE");
    }
    return rows;
  });
}

/** Sets an account's type (ordinary / ASK / other / unknown). */
export function setAccountType(db: Db, accountId: string, type: AccountType): boolean {
  const t = accountTypeSchema.parse(type);
  const acc = db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!acc) throw new MutationError(["Account not found."], 404, "NOT_FOUND");
  if (acc.accountType === t) return false;
  db.update(accounts).set({ accountType: t }).where(eq(accounts.id, accountId)).run();
  return true;
}

/** Creates an account without a trade (e.g. an ASK that so far holds only cash). Returns the existing one if the name is taken. */
export function ensureAccount(db: Db, profileId: ProfileId, a: { name: string; broker: string | null; accountType: AccountType; currency?: string }) {
  const existing = db.select().from(accounts).where(and(eq(accounts.profileId, profileId), eq(accounts.name, a.name))).get();
  if (existing) return existing;
  const row = { id: randomUUID(), profileId, name: a.name, broker: a.broker, accountType: accountTypeSchema.parse(a.accountType), currency: a.currency ?? "NOK", createdAt: nowIso() };
  db.insert(accounts).values(row).run();
  return db.select().from(accounts).where(eq(accounts.id, row.id)).get()!;
}

/** Renames one of a profile's accounts. Names are unique per profile; seed files match accounts by name. */
export function renameAccount(db: Db, profileId: ProfileId, from: string, to: string) {
  const name = to.trim();
  if (!name || name.length > 80) throw new MutationError(["The new name must be 1–80 characters."]);
  const acc = db.select().from(accounts).where(and(eq(accounts.profileId, profileId), eq(accounts.name, from))).get();
  if (!acc) throw new MutationError([`${profileId} has no account named "${from}".`], 404, "NOT_FOUND");
  const taken = db.select().from(accounts).where(and(eq(accounts.profileId, profileId), eq(accounts.name, name))).get();
  if (taken) throw new MutationError([`${profileId} already has an account named "${name}".`], 409, "CONFLICT");
  db.update(accounts).set({ name }).where(eq(accounts.id, acc.id)).run();
  return { ...acc, name };
}
