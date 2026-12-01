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
 * BANKRUPTCY: the company went bankrupt and the shares became worthless. Stored like a trade:
 *       quantity = shares written off (must be every share held), price 0, fee 0, FX 1.
 *       realized −= nokCost; quantity and both cost ledgers become zero. No transaction may
 *       follow a bankruptcy in the same account.
 *
 * CONVERT_OUT / CONVERT_IN: a merger or exchange of one company's shares for another's, without
 *       a sale. CONVERT_OUT removes every share held of the old company (price 0, fee 0, FX 1);
 *       cost leaves the position and nothing is realized. CONVERT_IN adds the new shares like a BUY
 *       without a fee, priced at the carried cost: price = old native cost / new shares and
 *       FX = old NOK cost / old native cost, so the NOK cost basis carries over unchanged.
 *       The seed importer writes both halves together.
 *
 * CASH_IN_LIEU: a reverse split or merger left a fractional share and the broker paid it out in cash.
 *       Removes exactly the fractional part of the holding (held − floor(held)), so a whole number of
 *       shares remains; quantity must equal that fraction to 20 decimal places (1/60 has no exact
 *       decimal form). price = cash per share in the instrument currency, 0 when the cash is unknown
 *       or nil (then FX 1); no fee. Broker method (as DNB reports it): the fraction's cost leaves the
 *       position WITHOUT being realized (tracked in droppedCostNok); only the cash received is
 *       realized: realized += fraction × price × fx.
 *
 * CASH_DISTRIBUTION: cash paid per share held without giving up shares, e.g. a special distribution to
 *       holders before a merger. quantity = every share held, or only the whole shares when the broker pays
 *       on whole shares (e.g. 2 of 2.625 held), price = gross cash per share (instrument
 *       currency), fee = tax withheld (instrument currency or NOK), fx = NOK per unit. Shares and cost are
 *       unchanged; realized += (quantity × price − fee) × fx, or settlementNok when given. Brokers (DNB)
 *       report it as realized on the paying company. Ordinary dividends are not recorded this way.
 *
 * SETTLEMENT: when a BUY, SELL or CASH_DISTRIBUTION carries settlementNok (the contract note's "Oppgjørsbeløp"), that
 *       exact NOK amount replaces (q × price ± fee) × fx: nokCost += settlementNok on a buy,
 *       proceedsNok = settlementNok on a sell. It includes what the fee fields do not, such as the
 *       US SEC fee and the broker's rounding to øre. It must lie within SETTLEMENT_TOLERANCE of the
 *       computed amount, which catches typos. The native ledger is unchanged.
 *
 * CASH: tradeCashNok() gives the signed NOK each transaction moves on the account (− buy, + sell,
 *       + distribution, + fractional payout, 0 otherwise), from the same amounts the ledger books.
 *       The cash ledger (cash.ts) places it on the settlement date.
 *
 * Fees may be in the instrument currency or in NOK. A NOK fee on a foreign-currency trade is
 * converted to native using the execution FX (fee / fx) for the native ledger only.
 */
import { D, type Dec, ZERO, dec } from "./decimal";

export type TxType = "BUY" | "SELL" | "SPLIT" | "BANKRUPTCY" | "CONVERT_OUT" | "CONVERT_IN" | "CASH_IN_LIEU" | "CASH_DISTRIBUTION";

/** Largest allowed gap between a settlement amount and the computed amount: 1 %, at least 20 NOK. */
export const SETTLEMENT_TOLERANCE = { pct: "0.01", minNok: "20" } as const;

/** The broker's settlement amount when given, after checking it against the computed amount. */
function settled(tx: LedgerTx, computed: Dec): Dec {
  if (tx.settlementNok == null || tx.settlementNok === "") return computed;
  if (tx.type !== "BUY" && tx.type !== "SELL" && tx.type !== "CASH_DISTRIBUTION") throw new LedgerError("Only a buy, a sell or a cash distribution can have a settlement amount.", "INVALID_VALUE", tx.id);
  const s = dec(tx.settlementNok);
  if (!s.greaterThan(0)) throw new LedgerError("A settlement amount must be greater than zero.", "INVALID_VALUE", tx.id);
  const allowed = D.max(computed.abs().times(SETTLEMENT_TOLERANCE.pct), dec(SETTLEMENT_TOLERANCE.minNok));
  if (s.minus(computed).abs().greaterThan(allowed)) {
    throw new LedgerError(
      `The ${tx.type.toLowerCase()} on ${tx.executedAt.slice(0, 10)} settles ${s.toFixed(2)} NOK, but quantity × price × FX ${tx.type === "BUY" ? "+" : "−"} fee gives ${computed.toFixed(2)} NOK. Check the contract note.`,
      "INVALID_VALUE",
      tx.id,
    );
  }
  return s;
}

/** Decimal places to which a CASH_IN_LIEU quantity must match the fractional part of the holding. */
export const FRACTION_DP = 20;

/** The fractional part of a share count (e.g. 0.5 of 10.5); zero for a whole number. */
export function fractionalPart(quantity: Dec): Dec {
  return quantity.minus(quantity.floor());
}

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
  /** BUY/SELL: exact NOK settled by the broker (positive); overrides the computed amount when set. */
  settlementNok?: string | null;
  /** YYYY-MM-DD the cash moves (value date); null/undefined = estimate from the settlement cycle. */
  settlementDate?: string | null;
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
  /** Cost removed with fractional shares (CASH_IN_LIEU) without being realized, as brokers report it. */
  droppedCostNok: Dec;
  /** Execution time of the BANKRUPTCY that wrote the position off, if any. */
  bankruptAt: string | null;
  /** Execution time of the latest CONVERT_OUT (shares exchanged into another company), if any. */
  convertedAt: string | null;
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
    bankruptAt: null,
    convertedAt: null,
    droppedCostNok: ZERO,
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
  if (pos.bankruptAt) {
    throw new LedgerError(`No transaction can follow the bankruptcy recorded on ${pos.bankruptAt.slice(0, 10)}.`, "INVALID_VALUE", tx.id);
  }
  const q = dec(tx.quantity);
  const price = dec(tx.price);
  const fx = dec(tx.fxRate);
  if (tx.type === "CONVERT_OUT") {
    if (!price.isZero() || !dec(tx.feeAmount).isZero() || !fx.equals(1)) {
      throw new LedgerError("A conversion out has price 0, no fee and FX rate 1.", "INVALID_VALUE", tx.id);
    }
    if (!pos.quantity.greaterThan(0) || !q.equals(pos.quantity)) {
      throw new LedgerError(
        `A conversion on ${tx.executedAt.slice(0, 10)} must remove all ${pos.quantity.toFixed()} shares held, not ${q.toFixed()}.`,
        "INVALID_VALUE",
        tx.id,
      );
    }
    return {
      ...pos,
      quantity: ZERO,
      costNative: ZERO,
      costNok: ZERO,
      txCount: pos.txCount + 1,
      firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
      lastExecutedAt: tx.executedAt,
      convertedAt: tx.executedAt,
    };
  }
  if (tx.type === "BANKRUPTCY") {
    if (!price.isZero() || !dec(tx.feeAmount).isZero() || !fx.equals(1)) {
      throw new LedgerError("A bankruptcy has price 0, no fee and FX rate 1.", "INVALID_VALUE", tx.id);
    }
    if (!pos.quantity.greaterThan(0) || !q.equals(pos.quantity)) {
      throw new LedgerError(
        `A bankruptcy on ${tx.executedAt.slice(0, 10)} must write off all ${pos.quantity.toFixed()} shares held, not ${q.toFixed()}.`,
        "INVALID_VALUE",
        tx.id,
      );
    }
    return {
      ...pos,
      quantity: ZERO,
      costNative: ZERO,
      costNok: ZERO,
      realizedNok: pos.realizedNok.minus(pos.costNok),
      txCount: pos.txCount + 1,
      firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
      lastExecutedAt: tx.executedAt,
      bankruptAt: tx.executedAt,
    };
  }
  if (tx.type === "CASH_DISTRIBUTION") {
    if (!price.greaterThan(0) || !fx.greaterThan(0)) throw new LedgerError("A cash distribution has a price above 0 and a positive FX rate.", "INVALID_VALUE", tx.id);
    if (!pos.quantity.greaterThan(0) || !(q.equals(pos.quantity) || (q.greaterThan(0) && q.equals(pos.quantity.floor())))) {
      throw new LedgerError(
        `A cash distribution on ${tx.executedAt.slice(0, 10)} is paid on all ${pos.quantity.toFixed()} shares held${pos.quantity.floor().equals(pos.quantity) ? "" : ` (or the ${pos.quantity.floor().toFixed()} whole shares)`}, not ${q.toFixed()}.`,
        "INVALID_VALUE",
        tx.id,
      );
    }
    const { feeNok } = feeParts(tx, fx);
    const net = settled(tx, q.times(price).times(fx).minus(feeNok));
    return {
      ...pos,
      realizedNok: pos.realizedNok.plus(net),
      proceedsNok: pos.proceedsNok.plus(net),
      txCount: pos.txCount + 1,
      firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
      lastExecutedAt: tx.executedAt,
    };
  }
  if (tx.type === "CASH_IN_LIEU") {
    if (price.isNegative() || !fx.greaterThan(0) || !dec(tx.feeAmount).isZero() || (price.isZero() && !fx.equals(1))) {
      throw new LedgerError("A fractional-share cash payout has price ≥ 0, no fee, and FX rate 1 when the price is 0.", "INVALID_VALUE", tx.id);
    }
    const fraction = fractionalPart(pos.quantity);
    if (fraction.isZero() || !q.toDecimalPlaces(FRACTION_DP).equals(fraction.toDecimalPlaces(FRACTION_DP))) {
      throw new LedgerError(
        `A fractional-share payout on ${tx.executedAt.slice(0, 10)} must remove the fraction ${fraction.toDecimalPlaces(FRACTION_DP).toFixed()} of the ${pos.quantity.toFixed()} shares held, not ${q.toFixed()}.`,
        "INVALID_VALUE",
        tx.id,
      );
    }
    const remaining = pos.quantity.minus(fraction);
    const removedNok = remaining.isZero() ? pos.costNok : pos.costNok.times(fraction).dividedBy(pos.quantity);
    const removedNative = remaining.isZero() ? pos.costNative : pos.costNative.times(fraction).dividedBy(pos.quantity);
    const proceedsNok = fraction.times(price).times(fx);
    return {
      ...pos,
      quantity: remaining,
      costNok: pos.costNok.minus(removedNok),
      costNative: pos.costNative.minus(removedNative),
      realizedNok: pos.realizedNok.plus(proceedsNok),
      droppedCostNok: pos.droppedCostNok.plus(removedNok),
      proceedsNok: pos.proceedsNok.plus(proceedsNok),
      txCount: pos.txCount + 1,
      firstExecutedAt: pos.firstExecutedAt ?? tx.executedAt,
      lastExecutedAt: tx.executedAt,
    };
  }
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
  if (tx.type === "BUY" || tx.type === "CONVERT_IN") {
    if (tx.type === "CONVERT_IN" && !dec(tx.feeAmount).isZero()) throw new LedgerError("A conversion cannot have a fee.", "INVALID_VALUE", tx.id);
    const computed = gross.times(fx).plus(feeNok);
    const nok = tx.type === "BUY" ? settled(tx, computed) : computed;
    next.quantity = pos.quantity.plus(q);
    next.costNative = pos.costNative.plus(gross).plus(feeNative);
    next.costNok = pos.costNok.plus(nok);
    // Carried-over cost is not new money invested.
    if (tx.type === "BUY") next.investedNok = pos.investedNok.plus(nok);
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
  const proceedsNok = settled(tx, gross.times(fx).minus(feeNok));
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
 * Signed NOK the transaction moves on the cash account: − for a buy, + for a sell, a cash distribution
 * (net of tax withheld) or a fractional-share payout; 0 for splits, conversions and write-offs.
 * Uses the broker's settlement amount when given, exactly as the position ledger does.
 */
export function tradeCashNok(tx: LedgerTx): Dec {
  const q = dec(tx.quantity);
  const fx = dec(tx.fxRate);
  switch (tx.type) {
    case "BUY":
      return settled(tx, q.times(dec(tx.price)).times(fx).plus(feeParts(tx, fx).feeNok)).negated();
    case "SELL":
      return settled(tx, q.times(dec(tx.price)).times(fx).minus(feeParts(tx, fx).feeNok));
    case "CASH_DISTRIBUTION":
      return settled(tx, q.times(dec(tx.price)).times(fx).minus(feeParts(tx, fx).feeNok));
    case "CASH_IN_LIEU":
      return q.times(dec(tx.price)).times(fx);
    default:
      return ZERO;
  }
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
