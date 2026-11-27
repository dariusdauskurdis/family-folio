/**
 * Moving weighted-average cost ledger.
 *
 * Each (account, instrument) pair is processed independently in execution order
 * (executed_at, then sequence). This is the dashboard analytics method; it is NOT
 * necessarily the Norwegian tax cost basis.
 *
 * BUY:  quantity += q
 *       nativeCost += q × price + fee(native)
 *       nokCost    += (q × price + fee(native)) × fx       (fee in NOK is added directly)
 * SELL: removed = cost × q / quantityBefore   (native and NOK ledgers separately)
 *       proceedsNok = (q × price − fee(native)) × fx       (fee in NOK is subtracted directly)
 *       realized    = proceedsNok − removedNok
 *       when quantity reaches zero, both cost ledgers are reset to exactly zero.
 *
 * SPLIT: a stock split or reverse split, stored in the same columns as a trade:
 *       quantity = new shares ("to"), price = old shares ("from"); fee 0, FX 1.
 *       A 3-for-1 split is quantity 3 / price 1; a 1-for-30 reverse split is quantity 1 / price 30.
 *       quantity := quantity × to / from. Cost and realized ledgers are unchanged, so the
 *       average cost per share moves inversely to the share count.
 *
 * Fees may be in the instrument currency or in NOK. A NOK fee on a foreign-currency trade is
 * converted to native using the execution FX (fee / fx) for the native ledger only.
 */
import { D, type Dec, ZERO, dec } from "./decimal";

export type TxType = "BUY" | "SELL" | "SPLIT";

/** New-shares-per-old-share multiplier of a SPLIT transaction (quantity / price). */
export function splitMultiplier(tx: Pick<LedgerTx, "quantity" | "price">): { to: Dec; from: Dec } {
  return { to: dec(tx.quantity), from: dec(tx.price) };
}

/** Applies a split to a share count exactly (multiply before dividing). */
export function applySplit(quantity: Dec, tx: Pick<LedgerTx, "quantity" | "price">): Dec {
  const { to, from } = splitMultiplier(tx);
  return quantity.times(to).dividedBy(from);
}

export interface LedgerTx {
  id: string;
  accountId: string;
  instrumentId: string;
  type: TxType;
  executedAt: string;
  sequence: number;
  quantity: string;
  price: string;
  currency: string;
  feeAmount: string;
  feeCurrency: string;
  fxRate: string;
}

export interface PositionState {
  accountId: string;
  instrumentId: string;
  currency: string;
  quantity: Dec;
  costNative: Dec;
  costNok: Dec;
  realizedNok: Dec;
  /** Sum of gross buy amounts in NOK incl. fees (for information). */
  investedNok: Dec;
  proceedsNok: Dec;
  txCount: number;
  firstExecutedAt: string | null;
  lastExecutedAt: string | null;
}

export class LedgerError extends Error {
  constructor(
    message: string,
    public readonly code: "OVERSELL" | "CURRENCY_MISMATCH" | "INVALID_FEE_CURRENCY" | "INVALID_VALUE",
    public readonly transactionId?: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

export function compareTx(a: Pick<LedgerTx, "executedAt" | "sequence">, b: Pick<LedgerTx, "executedAt" | "sequence">) {
  if (a.executedAt < b.executedAt) return -1;
  if (a.executedAt > b.executedAt) return 1;
  return a.sequence - b.sequence;
}

export function positionKey(accountId: string, instrumentId: string) {
  return `${accountId}::${instrumentId}`;
}

function emptyPosition(tx: LedgerTx): PositionState {
  return {
    accountId: tx.accountId,
    instrumentId: tx.instrumentId,
    currency: tx.currency,
    quantity: ZERO,
    costNative: ZERO,
    costNok: ZERO,
    realizedNok: ZERO,
    investedNok: ZERO,
    proceedsNok: ZERO,
    txCount: 0,
    firstExecutedAt: null,
    lastExecutedAt: null,
  };
}

function feeParts(tx: LedgerTx, fx: Dec): { feeNative: Dec; feeNok: Dec } {
  const fee = dec(tx.feeAmount);
  if (fee.isNegative()) throw new LedgerError("Fee cannot be negative.", "INVALID_VALUE", tx.id);
  if (tx.feeCurrency === tx.currency) return { feeNative: fee, feeNok: fee.times(fx) };
  if (tx.feeCurrency === "NOK") return { feeNative: fee.dividedBy(fx), feeNok: fee };
  throw new LedgerError(
    `Fee currency ${tx.feeCurrency} must be the instrument currency (${tx.currency}) or NOK.`,
    "INVALID_FEE_CURRENCY",
    tx.id,
  );
}

/** Applies one transaction to a position, returning a new state. Throws on oversell. */
export function applyTx(pos: PositionState, tx: LedgerTx): PositionState {
  if (tx.currency !== pos.currency) {
    throw new LedgerError(`Transaction currency ${tx.currency} does not match position currency ${pos.currency}.`, "CURRENCY_MISMATCH", tx.id);
  }
  const q = dec(tx.quantity);
  const price = dec(tx.price);
  const fx = dec(tx.fxRate);
  if (!q.greaterThan(0) || !price.greaterThan(0) || !fx.greaterThan(0)) {
    throw new LedgerError("Quantity, price and FX rate must be positive.", "INVALID_VALUE", tx.id);
  }
  if (tx.type === "SPLIT") {
    if (!dec(tx.feeAmount).isZero()) throw new LedgerError("A split cannot have a fee.", "INVALID_VALUE", tx.id);
    return {
      ...pos,
      quantity: applySplit(pos.quantity, tx),
      txCount: pos.txCount + 1,
      firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
      lastExecutedAt: tx.executedAt,
    };
  }
  const { feeNative, feeNok } = feeParts(tx, fx);
  const gross = q.times(price);
  const next: PositionState = {
    ...pos,
    txCount: pos.txCount + 1,
    firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
    lastExecutedAt: tx.executedAt,
  };
  if (tx.type === "BUY") {
    const nok = gross.times(fx).plus(feeNok);
    next.quantity = pos.quantity.plus(q);
    next.costNative = pos.costNative.plus(gross).plus(feeNative);
    next.costNok = pos.costNok.plus(nok);
    next.investedNok = pos.investedNok.plus(nok);
    return next;
  }
  if (q.greaterThan(pos.quantity)) {
    throw new LedgerError(
      `Sell of ${q.toFixed()} on ${tx.executedAt.slice(0, 10)} exceeds the ${pos.quantity.toFixed()} shares held at that time.`,
      "OVERSELL",
      tx.id,
    );
  }
  const remaining = pos.quantity.minus(q);
  const removedNok = pos.costNok.times(q).dividedBy(pos.quantity);
  const removedNative = pos.costNative.times(q).dividedBy(pos.quantity);
  const proceedsNok = gross.times(fx).minus(feeNok);
  next.quantity = remaining;
  if (remaining.isZero()) {
    next.costNok = ZERO;
    next.costNative = ZERO;
  } else {
    next.costNok = pos.costNok.minus(removedNok);
    next.costNative = pos.costNative.minus(removedNative);
  }
  next.realizedNok = pos.realizedNok.plus(proceedsNok.minus(removedNok));
  next.proceedsNok = pos.proceedsNok.plus(proceedsNok);
  return next;
}

/**
 * Processes a full set of transactions. Returns one position per (account, instrument).
 * Throws LedgerError for the first violation in chronological order.
 */
export function buildPositions(txs: readonly LedgerTx[], until?: string): Map<string, PositionState> {
  const sorted = [...txs].sort(compareTx);
  const out = new Map<string, PositionState>();
  for (const tx of sorted) {
    if (until && tx.executedAt > until) break;
    const key = positionKey(tx.accountId, tx.instrumentId);
    const pos = out.get(key) ?? emptyPosition(tx);
    out.set(key, applyTx(pos, tx));
  }
  return out;
}

/** Returns null when the ledger is valid, otherwise the first error. */
export function validateLedger(txs: readonly LedgerTx[]): LedgerError | null {
  try {
    buildPositions(txs);
    return null;
  } catch (e) {
    if (e instanceof LedgerError) return e;
    throw e;
  }
}

export function averageCostNative(pos: PositionState): Dec | null {
  return pos.quantity.greaterThan(0) ? pos.costNative.dividedBy(pos.quantity) : null;
}

export { D };
