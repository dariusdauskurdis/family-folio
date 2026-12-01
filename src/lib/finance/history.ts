/**
 * Portfolio market-value history reconstructed from actual dated holdings.
 *
 * Conventions (documented in README):
 * - Holdings at the end of date D include every transaction whose execution date (UTC) is <= D.
 * - Points are emitted only for dates on which at least one instrument in the scope has an
 *   observed raw (unadjusted) daily close, so no synthetic weekend/holiday points are invented.
 * - An instrument that did not trade on that date (e.g. holiday on its exchange) uses its last
 *   close up to PRICE_CARRY_DAYS calendar days old. FX uses the last rate up to FX_CARRY_DAYS old.
 * - If any held instrument lacks a usable close or FX rate, `valueNok` is null (a gap), never
 *   interpolated. The sum of the instruments that *are* priced is returned separately as
 *   `partialNok` together with the `missing` tickers, so the UI can show it as an explicitly
 *   labelled partial series instead of presenting it as complete.
 * - Exception for negligible holdings: if the holdings without a usable close are together worth at most
 *   NEGLIGIBLE_SHARE of the day's value at their last known close (any age, e.g. a delisted share left at
 *   0.0003 GBP), they are valued at that last known close, listed in `carried`, and the day counts as
 *   complete. Otherwise one worthless leftover would blank the chart for months.
 * - Only `adjustment = none` closes are used because share counts are not split-adjusted.
 *   Splits are not supported yet; see README limitations.
 * - This is market value, not investment return: buys and sells change the value.
 */
import { type Dec, ZERO, dec } from "./decimal";
import { applySplit, compareTx, FRACTION_DP, type LedgerTx } from "./ledger";

export const PRICE_CARRY_DAYS = 4;
export const FX_CARRY_DAYS = 4;
/** Largest share of a day's value that holdings valued at an old (carried) close may have: 0.5 %. */
export const NEGLIGIBLE_SHARE = 0.005;

export interface DatedValue {
  date: string;
  value: string;
}

export interface HistoryPoint {
  date: string;
  /** Complete market value; null if any held instrument could not be valued. */
  valueNok: number | null;
  /** Value of priced holdings only, set only when some holdings are missing. */
  partialNok: number | null;
  missing: string[];
  /** Negligible holdings valued at their last known (older) close on this day. */
  carried: string[];
}

export interface HistoryResult {
  points: HistoryPoint[];
  firstTransactionDate: string | null;
  observedDays: number;
  gapDays: number;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/** Last observation on or before `date` within `maxAge` days (binary search on sorted series). */
export function lookupAsOf(series: readonly DatedValue[] | undefined, date: string, maxAge: number): Dec | null {
  if (!series || series.length === 0) return null;
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid]!.date <= date) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  const obs = series[found]!;
  if (dayDiff(date, obs.date) > maxAge) return null;
  return dec(obs.value);
}

export function buildHistory(params: {
  txs: readonly LedgerTx[];
  instrumentCurrency: ReadonlyMap<string, string>;
  instrumentTicker: ReadonlyMap<string, string>;
  closes: ReadonlyMap<string, readonly DatedValue[]>;
  fx: ReadonlyMap<string, readonly DatedValue[]>;
  today: string;
}): HistoryResult {
  const txs = [...params.txs].sort(compareTx);
  if (txs.length === 0) return { points: [], firstTransactionDate: null, observedDays: 0, gapDays: 0 };
  const first = txs[0]!.executedAt.slice(0, 10);
  const instrumentIds = new Set(txs.map((t) => t.instrumentId));
  const rateAt = (instrumentId: string, date: string, maxAge: number): Dec | null => {
    const currency = params.instrumentCurrency.get(instrumentId) ?? "???";
    return currency === "NOK" ? dec(1) : lookupAsOf(params.fx.get(currency), date, maxAge);
  };

  const dates = new Set<string>();
  for (const id of instrumentIds) {
    for (const obs of params.closes.get(id) ?? []) {
      if (obs.date >= first && obs.date <= params.today) dates.add(obs.date);
    }
  }
  const sortedDates = [...dates].sort();
  const qty = new Map<string, Dec>();
  const points: HistoryPoint[] = [];
  let txIdx = 0;
  let gaps = 0;
  for (const date of sortedDates) {
    while (txIdx < txs.length && txs[txIdx]!.executedAt.slice(0, 10) <= date) {
      const t = txs[txIdx]!;
      const q = dec(t.quantity);
      const prev = qty.get(t.instrumentId) ?? ZERO;
      // A cash-in-lieu quantity is the fraction rounded to FRACTION_DP places (1/60 has no exact form): round the rest too.
      const next = t.type === "SPLIT" ? applySplit(prev, t) : t.type === "CASH_DISTRIBUTION" ? prev : t.type === "BUY" || t.type === "CONVERT_IN" ? prev.plus(q) : prev.minus(q);
      qty.set(t.instrumentId, t.type === "CASH_IN_LIEU" ? next.toDecimalPlaces(FRACTION_DP) : next);
      txIdx++;
    }
    let total = ZERO;
    let known = 0;
    const unpriced: { id: string; q: Dec }[] = [];
    for (const [instrumentId, q] of qty) {
      if (q.isZero()) continue;
      const close = lookupAsOf(params.closes.get(instrumentId), date, PRICE_CARRY_DAYS);
      const rate = rateAt(instrumentId, date, FX_CARRY_DAYS);
      if (!close || !rate) {
        unpriced.push({ id: instrumentId, q });
        continue;
      }
      total = total.plus(q.times(close).times(rate));
      known++;
    }
    const tickerOf = (id: string) => params.instrumentTicker.get(id) ?? id;
    let missing = unpriced.map((u) => tickerOf(u.id));
    let carried: string[] = [];
    if (unpriced.length && known) {
      // Value the unpriced holdings at their last known close; keep them only if negligible.
      let old = ZERO;
      let all = true;
      for (const u of unpriced) {
        const close = lookupAsOf(params.closes.get(u.id), date, Infinity);
        const rate = rateAt(u.id, date, Infinity);
        if (!close || !rate) { all = false; break; }
        old = old.plus(u.q.times(close).times(rate));
      }
      if (all && old.lessThanOrEqualTo(total.plus(old).times(NEGLIGIBLE_SHARE))) {
        total = total.plus(old);
        carried = missing;
        missing = [];
      }
    }
    if (missing.length) gaps++;
    const v = total.toDecimalPlaces(2).toNumber();
    points.push({ date, valueNok: missing.length ? null : v, partialNok: missing.length && known ? v : null, missing, carried });
  }
  return { points, firstTransactionDate: first, observedDays: points.length, gapDays: gaps };
}

/**
 * The points the portfolio-value chart shows, on screen and in the PDF alike: days on which every holding
 * is valued (negligible ones at their last known close), within the last `days` days (Infinity = all).
 * `carried` lists the negligible holdings valued at an older close on any shown day.
 */
export function chartSeries(points: readonly HistoryPoint[], today: string, days: number): { points: HistoryPoint[]; carried: string[] } {
  const from = Number.isFinite(days) ? new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10) : "";
  const shown = points.filter((p) => p.date >= from && p.valueNok !== null);
  return { points: shown, carried: [...new Set(shown.flatMap((p) => p.carried))].sort() };
}
