/**
 * Cash ledger: what is on each account's cash balance, settled or still pending.
 *
 * Two sources, never overlapping:
 * - cash_transactions: everything that is not a trade (opening balance, deposits, withdrawals,
 *   transfers between own accounts, dividends, interest, fees, tax payments, corrections).
 * - trades in `transactions`: their cash is derived with tradeCashNok() (the same amounts the
 *   position ledger books, incl. the broker's settlement amount), so it is never typed in twice.
 *
 * Dates
 * - bookedDate: when the movement happened (trade date in Oslo, or the statement's "Dato").
 * - valueDate: when the money counts on the account (settlement date / "Rentedato").
 *   A trade without a stored settlement date is estimated: US markets T+1 (from 2024-05-28),
 *   other markets T+2, counting weekdays only (exchange holidays are not known, so a holiday
 *   can make the estimate a day early). Estimated dates are flagged.
 * - On day D a movement is settled when valueDate <= D and pending when bookedDate <= D < valueDate.
 *
 * Opening balance
 * - Cash is tracked only for accounts with an OPENING_BALANCE: the verified settled balance at the
 *   end of its valueDate. Anything that settled on or before that date is already inside it, so
 *   earlier trades still count for holdings and cost but never touch cash a second time.
 * - Without an opening balance the account's cash is unknown (null), never zero.
 *
 * All amounts are NOK. Cash in other currencies is not supported yet (DNB converts trade proceeds).
 */
import { type Dec, ZERO, dec } from "./decimal";
import { type LedgerTx, type TxType, tradeCashNok } from "./ledger";

export const CASH_TYPES = ["OPENING_BALANCE", "DEPOSIT", "WITHDRAWAL", "TRANSFER_IN", "TRANSFER_OUT", "DIVIDEND", "INTEREST", "FEE", "TAX", "ADJUSTMENT", "OTHER"] as const;
export type CashType = (typeof CASH_TYPES)[number];

/**
 * Required sign of the amount: 1 = money in (> 0), -1 = money out (< 0), 0 = either direction (≠ 0).
 * An opening balance may be anything, including zero.
 */
export const CASH_SIGN: Record<CashType, 1 | -1 | 0> = {
  OPENING_BALANCE: 0,
  DEPOSIT: 1,
  WITHDRAWAL: -1,
  TRANSFER_IN: 1,
  TRANSFER_OUT: -1,
  DIVIDEND: 1,
  INTEREST: 0,
  FEE: -1,
  TAX: 0,
  ADJUSTMENT: 0,
  OTHER: 0,
};

export const CASH_TYPE_LABEL: Record<CashType, string> = {
  OPENING_BALANCE: "Opening balance",
  DEPOSIT: "Deposit",
  WITHDRAWAL: "Withdrawal",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
  DIVIDEND: "Dividend",
  INTEREST: "Interest",
  FEE: "Fee",
  TAX: "Tax",
  ADJUSTMENT: "Correction",
  OTHER: "Other (not identified yet)",
};

export interface CashTx {
  id: string;
  accountId: string;
  type: CashType;
  bookedDate: string;
  valueDate: string;
  /** Signed NOK decimal string (+ in, − out). */
  amount: string;
  transferId: string | null;
  reference?: string | null;
  notes?: string | null;
}

export interface CashFlow {
  id: string;
  accountId: string;
  kind: CashType | "TRADE";
  tradeType: TxType | null;
  instrumentId: string | null;
  transferId: string | null;
  bookedDate: string;
  valueDate: string;
  amount: Dec;
  /** The value date is an estimate from the settlement cycle, not the broker's. */
  estimatedDate: boolean;
  notes: string | null;
}

/** MICs of US exchanges (T+1 since 2024-05-28). */
const US_MICS = new Set(["XNAS", "XNGS", "XNMS", "XNCM", "XNYS", "ARCX", "BATS", "XASE", "IEXG", "EDGX"]);
const US_T1_FROM = "2024-05-28";

/** Calendar date in Oslo of an ISO timestamp. */
export function osloDate(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(typeof iso === "string" ? new Date(iso) : iso);
}

function addWeekdays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** Estimated settlement date: T+1 on US markets from 2024-05-28, otherwise T+2, weekdays only. */
export function estimateSettlementDate(tradeDate: string, mic: string): string {
  return addWeekdays(tradeDate, US_MICS.has(mic) && tradeDate >= US_T1_FROM ? 1 : 2);
}

export function compareFlows(a: CashFlow, b: CashFlow): number {
  return a.valueDate.localeCompare(b.valueDate) || a.bookedDate.localeCompare(b.bookedDate) || a.id.localeCompare(b.id);
}

/** All cash movements: stored cash transactions plus the cash leg of every trade that moves money. */
export function buildCashFlows(params: { cash: readonly CashTx[]; trades: readonly LedgerTx[]; instrumentMic: ReadonlyMap<string, string> }): CashFlow[] {
  const out: CashFlow[] = params.cash.map((c) => ({
    id: c.id,
    accountId: c.accountId,
    kind: c.type,
    tradeType: null,
    instrumentId: null,
    transferId: c.transferId,
    bookedDate: c.bookedDate,
    valueDate: c.valueDate,
    amount: dec(c.amount),
    estimatedDate: false,
    notes: c.notes ?? null,
  }));
  for (const t of params.trades) {
    const amount = tradeCashNok(t);
    if (amount.isZero()) continue;
    const bookedDate = osloDate(t.executedAt);
    // A distribution or fractional payout is booked as paid; only exchange trades have a settlement cycle.
    const cycle = t.type === "BUY" || t.type === "SELL";
    const valueDate = t.settlementDate ?? (cycle ? estimateSettlementDate(bookedDate, params.instrumentMic.get(t.instrumentId) ?? "") : bookedDate);
    out.push({
      id: t.id,
      accountId: t.accountId,
      kind: "TRADE",
      tradeType: t.type,
      instrumentId: t.instrumentId,
      transferId: null,
      bookedDate,
      valueDate,
      amount,
      estimatedDate: !t.settlementDate && cycle,
      notes: null,
    });
  }
  return out.sort(compareFlows);
}

export interface CashBreakdown {
  openingNok: string;
  depositsNok: string;
  withdrawalsNok: string;
  transfersInNok: string;
  transfersOutNok: string;
  dividendsNok: string;
  interestNok: string;
  feesNok: string;
  taxNok: string;
  adjustmentsNok: string;
  unclassifiedNok: string;
  buysNok: string;
  salesNok: string;
  /** Cash distributions and fractional-share payouts from the position ledger. */
  distributionsNok: string;
}

export interface AccountCash {
  accountId: string;
  /** False when the account has no opening balance: its cash is unknown. */
  tracked: boolean;
  /** Value date of the opening balance (cash known from the end of that day). */
  trackedFrom: string | null;
  settledNok: string | null;
  pendingNok: string | null;
  /** settled + pending. */
  totalNok: string | null;
  /** Movements booked but not yet settled, oldest first. */
  pending: CashFlow[];
  /** Movements counted since the opening balance (incl. it), oldest first; includes pending ones. */
  flows: CashFlow[];
  breakdown: CashBreakdown | null;
  /** First day the settled balance went below zero: usually a missing deposit or a wrong amount. */
  firstNegative: { date: string; balanceNok: string } | null;
  unclassifiedCount: number;
  /** A setup problem that stops tracking, e.g. two opening balances. */
  error: string | null;
}

const fix = (d: Dec) => d.toFixed(2);

/** Cash position of one account on `today` (YYYY-MM-DD, Oslo). */
export function accountCash(allFlows: readonly CashFlow[], accountId: string, today: string): AccountCash {
  const own = allFlows.filter((f) => f.accountId === accountId);
  const openings = own.filter((f) => f.kind === "OPENING_BALANCE");
  const untracked = (error: string | null): AccountCash => ({
    accountId, tracked: false, trackedFrom: null, settledNok: null, pendingNok: null, totalNok: null,
    pending: [], flows: [], breakdown: null, firstNegative: null, unclassifiedCount: 0, error,
  });
  if (openings.length === 0) return untracked(null);
  if (openings.length > 1) return untracked(`${openings.length} opening balances recorded; keep exactly one.`);
  const ob = openings[0]!;
  // Anything settled on or before the opening date is already inside the opening balance.
  const counted = own.filter((f) => f === ob || (f.valueDate > ob.valueDate && f.bookedDate <= today)).sort(compareFlows);
  let settled = ZERO, pending = ZERO;
  const sums: Record<keyof CashBreakdown, Dec> = {
    openingNok: ZERO, depositsNok: ZERO, withdrawalsNok: ZERO, transfersInNok: ZERO, transfersOutNok: ZERO, dividendsNok: ZERO,
    interestNok: ZERO, feesNok: ZERO, taxNok: ZERO, adjustmentsNok: ZERO, unclassifiedNok: ZERO, buysNok: ZERO, salesNok: ZERO, distributionsNok: ZERO,
  };
  const key: Record<CashType, keyof CashBreakdown> = {
    OPENING_BALANCE: "openingNok", DEPOSIT: "depositsNok", WITHDRAWAL: "withdrawalsNok", TRANSFER_IN: "transfersInNok", TRANSFER_OUT: "transfersOutNok",
    DIVIDEND: "dividendsNok", INTEREST: "interestNok", FEE: "feesNok", TAX: "taxNok", ADJUSTMENT: "adjustmentsNok", OTHER: "unclassifiedNok",
  };
  let running = ZERO;
  let firstNegative: AccountCash["firstNegative"] = null;
  for (let i = 0; i < counted.length; i++) {
    const f = counted[i]!;
    if (f.valueDate <= today) {
      settled = settled.plus(f.amount);
      running = running.plus(f.amount);
      // Check the balance at the end of each value date (several movements can share a day).
      const endOfDay = counted[i + 1]?.valueDate !== f.valueDate;
      if (endOfDay && !firstNegative && running.lessThan("-0.005")) firstNegative = { date: f.valueDate, balanceNok: fix(running) };
    } else pending = pending.plus(f.amount);
    if (f.kind === "TRADE") {
      const k = f.tradeType === "BUY" ? "buysNok" : f.tradeType === "SELL" ? "salesNok" : "distributionsNok";
      sums[k] = sums[k].plus(f.amount);
    } else sums[key[f.kind]] = sums[key[f.kind]].plus(f.amount);
  }
  const breakdown = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, fix(v)])) as unknown as CashBreakdown;
  return {
    accountId,
    tracked: true,
    trackedFrom: ob.valueDate,
    settledNok: fix(settled),
    pendingNok: fix(pending),
    totalNok: fix(settled.plus(pending)),
    pending: counted.filter((f) => f.valueDate > today),
    flows: counted,
    breakdown,
    firstNegative,
    unclassifiedCount: counted.filter((f) => f.kind === "OTHER").length,
    error: null,
  };
}

export interface ScopeCash {
  accounts: AccountCash[];
  /** Every selected account has an opening balance. */
  complete: boolean;
  untrackedAccountIds: string[];
  /** Sums over tracked accounts only (null when none is tracked). */
  settledNok: string | null;
  pendingNok: string | null;
  totalNok: string | null;
  /** Earliest opening date among tracked accounts. */
  trackedFrom: string | null;
  breakdown: CashBreakdown | null;
  /**
   * Transfers whose other leg is in a selected account cancel out; only transfers to or from
   * accounts outside the selection remain in transfersIn/OutNok.
   */
  internalTransfersNok: string;
}

/** Cash of a set of accounts (a portfolio or one account). Transfers between selected accounts are internal. */
export function scopeCash(allFlows: readonly CashFlow[], accountIds: readonly string[], today: string): ScopeCash {
  const accs = accountIds.map((id) => accountCash(allFlows, id, today));
  const tracked = accs.filter((a) => a.tracked);
  const selected = new Set(accountIds);
  // Transfer ids with both legs inside the selection.
  const legs = new Map<string, number>();
  for (const a of tracked) for (const f of a.flows) if (f.transferId && selected.has(f.accountId)) legs.set(f.transferId, (legs.get(f.transferId) ?? 0) + 1);
  let internal = ZERO;
  let breakdown: CashBreakdown | null = null;
  if (tracked.length) {
    const sum = (k: keyof CashBreakdown) => tracked.reduce((s, a) => s.plus(dec(a.breakdown![k])), ZERO);
    const keys = Object.keys(tracked[0]!.breakdown!) as (keyof CashBreakdown)[];
    const b = Object.fromEntries(keys.map((k) => [k, sum(k)])) as Record<keyof CashBreakdown, Dec>;
    for (const a of tracked) {
      for (const f of a.flows) {
        if (!f.transferId || (legs.get(f.transferId) ?? 0) < 2) continue;
        if (f.kind === "TRANSFER_IN") { b.transfersInNok = b.transfersInNok.minus(f.amount); internal = internal.plus(f.amount); }
        if (f.kind === "TRANSFER_OUT") b.transfersOutNok = b.transfersOutNok.minus(f.amount);
      }
    }
    breakdown = Object.fromEntries(keys.map((k) => [k, fix(b[k])])) as unknown as CashBreakdown;
  }
  const total = (k: "settledNok" | "pendingNok" | "totalNok") => (tracked.length ? fix(tracked.reduce((s, a) => s.plus(dec(a[k]!)), ZERO)) : null);
  return {
    accounts: accs,
    complete: accs.length > 0 && tracked.length === accs.length,
    untrackedAccountIds: accs.filter((a) => !a.tracked).map((a) => a.accountId),
    settledNok: total("settledNok"),
    pendingNok: total("pendingNok"),
    totalNok: total("totalNok"),
    trackedFrom: tracked.map((a) => a.trackedFrom!).sort()[0] ?? null,
    breakdown,
    internalTransfersNok: fix(internal),
  };
}
