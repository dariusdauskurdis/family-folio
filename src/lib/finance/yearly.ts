/**
 * Realized and unrealized P/L per calendar year.
 *
 * Conventions:
 * - A transaction belongs to the calendar year of its execution date (UTC), matching history.ts.
 * - Realized P/L of year Y = sum of realized gains of the SELLs executed in Y, using the same
 *   moving weighted-average cost ledger as the dashboard (not the Norwegian tax basis).
 * - Unrealized P/L at the end of a past year Y = market value of the holdings at 31 Dec Y minus
 *   their open cost basis at that date. Market value uses the last raw daily close and FX rate
 *   within the carry windows of history.ts. If any held instrument cannot be valued, the year-end
 *   unrealized figure is null (the priced part is returned separately, labelled partial).
 * - For the current year the "year-end" is now, valued with the caller's current NOK unit prices.
 * - Change in unrealized during Y = unrealized(end of Y) − unrealized(end of Y−1); zero before the
 *   first transaction. Null if either side is unknown.
 */
import { type Dec, ZERO, dec } from "./decimal";
import { applyTx, compareTx, type LedgerTx, type PositionState, positionKey } from "./ledger";
import { FX_CARRY_DAYS, PRICE_CARRY_DAYS, type DatedValue, lookupAsOf } from "./history";

export interface YearInstrumentRow {
  instrumentId: string;
  ticker: string;
  name: string;
  realizedNok: string;
  sells: number;
  /** Open position at the end of the year (or now, for the current year). */
  quantity: string;
  costNok: string;
  valueNok: string | null;
  unrealizedNok: string | null;
}

export interface YearRow {
  year: number;
  isCurrent: boolean;
  /** ISO date the unrealized figures are measured at (31 Dec, or today for the current year). */
  asOf: string;
  realizedNok: string;
  sells: number;
  openCostNok: string;
  valueNok: string | null;
  unrealizedNok: string | null;
  /** Unrealized P/L of the priced holdings only, set when some holdings could not be valued. */
  partialUnrealizedNok: string | null;
  missing: string[];
  unrealizedChangeNok: string | null;
  instruments: YearInstrumentRow[];
}

export interface YearlyParams {
  txs: readonly LedgerTx[];
  instruments: ReadonlyMap<string, { ticker: string; name: string; currency: string }>;
  closes: ReadonlyMap<string, readonly DatedValue[]>;
  fx: ReadonlyMap<string, readonly DatedValue[]>;
  /** Current NOK value of one share, per instrument; absent when it cannot be valued. */
  currentUnitNok: ReadonlyMap<string, Dec>;
  today: string;
}

interface Acc {
  realized: Dec;
  sells: number;
}

function snapshot(
  positions: ReadonlyMap<string, PositionState>,
  priceAt: (instrumentId: string, currency: string) => Dec | null,
  params: YearlyParams,
) {
  const byInstrument = new Map<string, { quantity: Dec; cost: Dec; currency: string }>();
  for (const p of positions.values()) {
    if (p.quantity.isZero()) continue;
    const cur = byInstrument.get(p.instrumentId) ?? { quantity: ZERO, cost: ZERO, currency: p.currency };
    cur.quantity = cur.quantity.plus(p.quantity);
    cur.cost = cur.cost.plus(p.costNok);
    byInstrument.set(p.instrumentId, cur);
  }
  let cost = ZERO, value = ZERO, pricedUnrealized = ZERO;
  const missing: string[] = [];
  const rows = new Map<string, { quantity: Dec; cost: Dec; value: Dec | null }>();
  for (const [id, h] of byInstrument) {
    cost = cost.plus(h.cost);
    const unit = priceAt(id, h.currency);
    const v = unit ? h.quantity.times(unit) : null;
    if (v) {
      value = value.plus(v);
      pricedUnrealized = pricedUnrealized.plus(v.minus(h.cost));
    } else {
      missing.push(params.instruments.get(id)?.ticker ?? id);
    }
    rows.set(id, { quantity: h.quantity, cost: h.cost, value: v });
  }
  missing.sort();
  return { cost, value: missing.length ? null : value, unrealized: missing.length ? null : value.minus(cost), pricedUnrealized, missing, rows };
}

export function buildYearly(params: YearlyParams): YearRow[] {
  const txs = [...params.txs].sort(compareTx);
  if (!txs.length) return [];
  const firstYear = Number(txs[0]!.executedAt.slice(0, 4));
  const currentYear = Number(params.today.slice(0, 4));
  const lastYear = Math.max(currentYear, Number(txs.at(-1)!.executedAt.slice(0, 4)));

  const positions = new Map<string, PositionState>();
  const out: YearRow[] = [];
  let idx = 0;
  let prevUnrealized: Dec | null = ZERO;
  for (let year = firstYear; year <= lastYear; year++) {
    const isCurrent = year === currentYear;
    const end = isCurrent ? params.today : `${year}-12-31`;
    const perInstrument = new Map<string, Acc>();
    let realized = ZERO;
    let sells = 0;
    while (idx < txs.length && Number(txs[idx]!.executedAt.slice(0, 4)) <= year) {
      const tx = txs[idx++]!;
      const key = positionKey(tx.accountId, tx.instrumentId);
      const before = positions.get(key) ?? {
        accountId: tx.accountId, instrumentId: tx.instrumentId, currency: tx.currency,
        quantity: ZERO, costNative: ZERO, costNok: ZERO, realizedNok: ZERO, investedNok: ZERO, proceedsNok: ZERO,
        txCount: 0, firstExecutedAt: null, lastExecutedAt: null,
      };
      const after = applyTx(before, tx);
      positions.set(key, after);
      if (tx.type === "SELL") {
        const gain = after.realizedNok.minus(before.realizedNok);
        realized = realized.plus(gain);
        sells++;
        const a = perInstrument.get(tx.instrumentId) ?? { realized: ZERO, sells: 0 };
        a.realized = a.realized.plus(gain);
        a.sells++;
        perInstrument.set(tx.instrumentId, a);
      }
    }

    const priceAt = (id: string, currency: string): Dec | null => {
      if (isCurrent) return params.currentUnitNok.get(id) ?? null;
      const close = lookupAsOf(params.closes.get(id), end, PRICE_CARRY_DAYS);
      const rate = currency === "NOK" ? dec(1) : lookupAsOf(params.fx.get(currency), end, FX_CARRY_DAYS);
      return close && rate ? close.times(rate) : null;
    };
    const snap = snapshot(positions, priceAt, params);

    const ids = new Set([...perInstrument.keys(), ...snap.rows.keys()]);
    const instruments: YearInstrumentRow[] = [...ids].map((id) => {
      const info = params.instruments.get(id);
      const r = perInstrument.get(id);
      const h = snap.rows.get(id);
      return {
        instrumentId: id,
        ticker: info?.ticker ?? id,
        name: info?.name ?? "",
        realizedNok: (r?.realized ?? ZERO).toFixed(),
        sells: r?.sells ?? 0,
        quantity: (h?.quantity ?? ZERO).toFixed(),
        costNok: (h?.cost ?? ZERO).toFixed(),
        valueNok: h ? (h.value ? h.value.toFixed() : null) : "0",
        unrealizedNok: h ? (h.value ? h.value.minus(h.cost).toFixed() : null) : "0",
      };
    }).sort((a, b) => a.ticker.localeCompare(b.ticker));

    out.push({
      year,
      isCurrent,
      asOf: end,
      realizedNok: realized.toFixed(),
      sells,
      openCostNok: snap.cost.toFixed(),
      valueNok: snap.value ? snap.value.toFixed() : null,
      unrealizedNok: snap.unrealized ? snap.unrealized.toFixed() : null,
      partialUnrealizedNok: snap.missing.length && snap.rows.size > snap.missing.length ? snap.pricedUnrealized.toFixed() : null,
      missing: snap.missing,
      unrealizedChangeNok: snap.unrealized && prevUnrealized ? snap.unrealized.minus(prevUnrealized).toFixed() : null,
      instruments,
    });
    prevUnrealized = snap.unrealized;
  }
  return out.reverse();
}
