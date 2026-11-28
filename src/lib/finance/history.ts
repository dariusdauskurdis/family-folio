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
 * - Only `adjustment = none` closes are used because share counts are not split-adjusted.
 *   Splits are not supported yet; see README limitations.
 * - This is market value, not investment return: buys and sells change the value.
 */
import { type Dec, ZERO, dec } from "./decimal";
import { applySplit, compareTx, FRACTION_DP, type LedgerTx } from "./ledger";

export const PRICE_CARRY_DAYS = 4;
export const FX_CARRY_DAYS = 4;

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
      const next = t.type === "SPLIT" ? applySplit(prev, t) : t.type === "BUY" || t.type === "CONVERT_IN" ? prev.plus(q) : prev.minus(q);
      qty.set(t.instrumentId, t.type === "CASH_IN_LIEU" ? next.toDecimalPlaces(FRACTION_DP) : next);
      txIdx++;
    }
    let total = ZERO;
    let known = 0;
    const missing: string[] = [];
    for (const [instrumentId, q] of qty) {
      if (q.isZero()) continue;
      const close = lookupAsOf(params.closes.get(instrumentId), date, PRICE_CARRY_DAYS);
      const currency = params.instrumentCurrency.get(instrumentId) ?? "???";
      const rate = currency === "NOK" ? dec(1) : lookupAsOf(params.fx.get(currency), date, FX_CARRY_DAYS);
      if (!close || !rate) {
        missing.push(params.instrumentTicker.get(instrumentId) ?? instrumentId);
        continue;
      }
      total = total.plus(q.times(close).times(rate));
      known++;
    }
    if (missing.length) gaps++;
    const v = total.toDecimalPlaces(2).toNumber();
    points.push({ date, valueNok: missing.length ? null : v, partialNok: missing.length && known ? v : null, missing });
  }
  return { points, firstTransactionDate: first, observedDays: points.length, gapDays: gaps };
}
