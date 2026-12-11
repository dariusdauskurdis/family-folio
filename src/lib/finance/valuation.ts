/**
 * Scope aggregation and valuation. Pure functions; no database access.
 *
 * Family aggregates already-calculated account positions (costs are never pooled before
 * sales are processed). Valuation never treats missing quotes or FX as zero.
 */
import { D, type Dec, ZERO, dec } from "./decimal";
import { averageCostNative, type PositionState } from "./ledger";

export const QUOTE_STALE_DAYS = 5;
export const FX_STALE_DAYS = 7;

export type QuoteStatus = "valid" | "delayed" | "closed" | "stale" | "missing" | "invalid";
export type FxStatus = "base" | "valid" | "stale" | "missing";

export interface QuoteInput {
  instrumentId: string;
  price: string;
  currency: string;
  marketTimestamp: string;
  retrievedAt: string;
  provider: string;
  sourceUrl: string | null;
  quoteType: "realtime" | "delayed" | "close" | "unknown";
  session: string;
  delayMinutes: number | null;
}

export interface FxInput {
  currency: string;
  date: string;
  rate: string;
  provider: string;
  retrievedAt: string;
}

export interface InstrumentInfo {
  id: string;
  ticker: string;
  mic: string;
  name: string;
  currency: string;
  sector: string | null;
  country: string | null;
}

export interface AccountInfo {
  id: string;
  name: string;
  profileId: string;
  accountType: string;
  broker: string | null;
}

const DAY_MS = 86_400_000;

export function classifyQuote(quote: QuoteInput | undefined, currency: string, now: Date): QuoteStatus {
  if (!quote) return "missing";
  if (quote.currency !== currency) return "invalid";
  const age = now.getTime() - Date.parse(quote.marketTimestamp);
  if (age > QUOTE_STALE_DAYS * DAY_MS) return "stale";
  if (quote.quoteType === "close" || quote.session === "closed") return "closed";
  if (quote.quoteType === "delayed" || (quote.delayMinutes ?? 0) > 0) return "delayed";
  if (quote.quoteType === "realtime") return "valid";
  return "delayed"; // unknown latency is shown as delayed, never as live
}

export function classifyFx(currency: string, fx: FxInput | undefined, now: Date): FxStatus {
  if (currency === "NOK") return "base";
  if (!fx) return "missing";
  const age = now.getTime() - Date.parse(`${fx.date}T23:59:59Z`);
  return age > FX_STALE_DAYS * DAY_MS ? "stale" : "valid";
}

export interface AccountSlice {
  accountId: string;
  accountName: string;
  profileId: string;
  quantity: string;
  costNok: string;
  costNative: string;
  realizedNok: string;
  txCount: number;
  bankruptAt: string | null;
  convertedAt: string | null;
}

export interface ScopePosition {
  instrument: InstrumentInfo;
  color: string;
  active: boolean;
  /**
   * Set when no shares are held and the holding ended in a BANKRUPTCY write-off (latest write-off
   * across the scope's accounts). Such a position is not counted as "sold".
   */
  bankruptAt: string | null;
  /** Set when no shares are held and the last account to close did so by converting into another company. */
  convertedAt: string | null;
  quantity: string;
  costNative: string;
  costNok: string;
  avgCostNative: string | null;
  realizedNok: string;
  /** Lifetime NOK paid for purchases incl. fees (carried-over cost from a share exchange excluded). */
  investedNok: string;
  /** Lifetime NOK received from sales and fractional-share payouts, after fees. */
  proceedsNok: string;
  /** investedNok − proceedsNok ("net in shares"). Not deposits: realized profit lowers it. Negative when sales exceeded purchases. */
  netInvestedNok: string;
  /** Realized + unrealized. Null when an active position cannot be valued. */
  totalReturnNok: string | null;
  /** Closed positions only (else null): execution time of the last transaction that closed the holding. */
  closedAt: string | null;
  /**
   * Closed positions only (else null): cost of every share sold or written off (proceedsNok − realizedNok),
   * so realized = proceeds − this cost. Cost carried into another company by a share exchange is not included.
   */
  closedCostNok: string | null;
  /** Closed positions only: realizedNok / closedCostNok × 100; null when not closed or the cost is zero. */
  realizedPct: string | null;
  txCount: number;
  accounts: AccountSlice[];
  quote: (QuoteInput & { status: QuoteStatus }) | { status: "missing" | "invalid" };
  fx: { status: FxStatus; rate: string | null; date: string | null };
  /** Null when the position cannot be valued (missing/invalid quote or missing FX). Zero when closed. */
  valueNok: string | null;
  unrealizedNok: string | null;
  unrealizedPct: string | null;
}

export interface ScopeMetrics {
  valueNok: string;
  openCostNok: string;
  pricedCostNok: string;
  unrealizedNok: string;
  unrealizedPct: string | null;
  realizedNok: string;
  investedNok: string;
  proceedsNok: string;
  netInvestedNok: string;
  /** Realized + unrealized of priced holdings (partial when unpricedTickers is non-empty). */
  totalReturnNok: string;
  activeCount: number;
  pricedCount: number;
  unpricedTickers: string[];
  staleTickers: string[];
  latestQuoteAt: string | null;
  oldestQuoteAt: string | null;
}

export interface AllocationSlice {
  instrumentId: string;
  ticker: string;
  name: string;
  color: string;
  valueNok: string;
  /** Share of the known securities value. */
  pct: string;
  /** Share of securities + cash; null when cash is not known for every selected account. */
  pctWithCash: string | null;
}

export interface Allocation {
  slices: AllocationSlice[];
  totalKnownNok: string;
  /** Cash (settled + pending) as its own slice of securities + cash; null when cash is unknown. */
  cash: { valueNok: string; pct: string } | null;
  complete: boolean;
  missingTickers: string[];
}

export const PALETTE = [
  "#306b9f", "#16a085", "#e4a348", "#8874c4", "#d66b79", "#6c859b",
  "#3e9bd1", "#9aa83a", "#c7793b", "#5a6fd6", "#2f8a7a", "#b25aa0",
];

/** Stable color: based on the instrument's position in the global, creation-ordered instrument list. */
export function colorFor(instrumentId: string, orderedIds: readonly string[]): string {
  const idx = orderedIds.indexOf(instrumentId);
  return PALETTE[(idx < 0 ? 0 : idx) % PALETTE.length]!;
}

export interface AggregateInput {
  positions: Iterable<PositionState>;
  accountIds: ReadonlySet<string>;
  accounts: ReadonlyMap<string, AccountInfo>;
  instruments: ReadonlyMap<string, InstrumentInfo>;
  instrumentOrder: readonly string[];
  quotes: ReadonlyMap<string, QuoteInput>;
  fx: ReadonlyMap<string, FxInput>;
  now: Date;
}

export function aggregateScope(input: AggregateInput): ScopePosition[] {
  const byInstrument = new Map<string, PositionState[]>();
  for (const p of input.positions) {
    if (!input.accountIds.has(p.accountId)) continue;
    const list = byInstrument.get(p.instrumentId) ?? [];
    list.push(p);
    byInstrument.set(p.instrumentId, list);
  }
  const out: ScopePosition[] = [];
  for (const [instrumentId, list] of byInstrument) {
    const instrument = input.instruments.get(instrumentId);
    if (!instrument) continue;
    let quantity = ZERO, costNative = ZERO, costNok = ZERO, realized = ZERO, invested = ZERO, proceeds = ZERO, txCount = 0;
    for (const p of list) {
      quantity = quantity.plus(p.quantity);
      costNative = costNative.plus(p.costNative);
      costNok = costNok.plus(p.costNok);
      realized = realized.plus(p.realizedNok);
      invested = invested.plus(p.investedNok);
      proceeds = proceeds.plus(p.proceedsNok);
      txCount += p.txCount;
    }
    const active = list.some((p) => p.quantity.greaterThan(0));
    const writeOffs = list.map((p) => p.bankruptAt).filter((d): d is string => d !== null).sort();
    const bankruptAt = !active ? writeOffs.at(-1) ?? null : null;
    const lastClose = (p: PositionState) => p.lastExecutedAt ?? "";
    const closedLast = !active ? [...list].sort((a, b) => lastClose(a).localeCompare(lastClose(b))).at(-1) : undefined;
    const convertedAt = !bankruptAt && closedLast?.convertedAt && closedLast.convertedAt === closedLast.lastExecutedAt ? closedLast.convertedAt : null;
    const quote = input.quotes.get(instrumentId);
    const qStatus = classifyQuote(quote, instrument.currency, input.now);
    const fxRow = input.fx.get(instrument.currency);
    const fxStatus = classifyFx(instrument.currency, fxRow, input.now);
    const fxRate: Dec | null = fxStatus === "base" ? dec(1) : fxRow ? dec(fxRow.rate) : null;
    let valueNok: Dec | null = null;
    if (!active) valueNok = ZERO;
    else if (quote && qStatus !== "missing" && qStatus !== "invalid" && fxRate) {
      valueNok = quantity.times(dec(quote.price)).times(fxRate);
    }
    const unrealized = active && valueNok ? valueNok.minus(costNok) : null;
    const avg = averageCostNative({ quantity, costNative } as PositionState);
    const closedCost = !active ? proceeds.minus(realized) : null;
    out.push({
      instrument,
      color: colorFor(instrumentId, input.instrumentOrder),
      active,
      bankruptAt,
      convertedAt,
      quantity: quantity.toFixed(),
      costNative: costNative.toFixed(),
      costNok: costNok.toFixed(),
      avgCostNative: avg ? avg.toFixed() : null,
      realizedNok: realized.toFixed(),
      investedNok: invested.toFixed(),
      proceedsNok: proceeds.toFixed(),
      netInvestedNok: invested.minus(proceeds).toFixed(),
      totalReturnNok: !active ? realized.toFixed() : unrealized ? realized.plus(unrealized).toFixed() : null,
      closedAt: closedLast?.lastExecutedAt ?? null,
      closedCostNok: closedCost ? closedCost.toFixed() : null,
      realizedPct: closedCost && closedCost.greaterThan(0) ? realized.dividedBy(closedCost).times(100).toFixed() : null,
      txCount,
      accounts: list.map((p) => {
        const acc = input.accounts.get(p.accountId);
        return {
          accountId: p.accountId,
          accountName: acc?.name ?? "Unknown account",
          profileId: acc?.profileId ?? "unknown",
          quantity: p.quantity.toFixed(),
          costNok: p.costNok.toFixed(),
          costNative: p.costNative.toFixed(),
          realizedNok: p.realizedNok.toFixed(),
          txCount: p.txCount,
          bankruptAt: p.bankruptAt,
          convertedAt: p.convertedAt,
        };
      }),
      quote: quote && qStatus !== "missing" ? { ...quote, status: qStatus } : { status: qStatus === "invalid" ? "invalid" : "missing" },
      fx: { status: fxStatus, rate: fxRate ? fxRate.toFixed() : null, date: fxRow?.date ?? null },
      valueNok: valueNok ? valueNok.toFixed() : null,
      unrealizedNok: unrealized ? unrealized.toFixed() : null,
      unrealizedPct: unrealized && costNok.greaterThan(0) ? unrealized.dividedBy(costNok).times(100).toFixed() : null,
    });
  }
  return out.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const av = a.valueNok ? dec(a.valueNok) : null;
    const bv = b.valueNok ? dec(b.valueNok) : null;
    if (av && bv && !av.equals(bv)) return bv.comparedTo(av);
    if (av && !bv) return -1;
    if (!av && bv) return 1;
    return a.instrument.ticker.localeCompare(b.instrument.ticker);
  });
}

export function computeMetrics(positions: readonly ScopePosition[]): ScopeMetrics {
  let value = ZERO, openCost = ZERO, pricedCost = ZERO, unrealized = ZERO, realized = ZERO, invested = ZERO, proceeds = ZERO;
  let pricedCount = 0;
  const unpriced: string[] = [];
  const stale: string[] = [];
  const quoteTimes: string[] = [];
  for (const p of positions) {
    realized = realized.plus(dec(p.realizedNok));
    invested = invested.plus(dec(p.investedNok));
    proceeds = proceeds.plus(dec(p.proceedsNok));
    if (!p.active) continue;
    openCost = openCost.plus(dec(p.costNok));
    if (p.valueNok !== null && p.unrealizedNok !== null) {
      pricedCount++;
      value = value.plus(dec(p.valueNok));
      pricedCost = pricedCost.plus(dec(p.costNok));
      unrealized = unrealized.plus(dec(p.unrealizedNok));
    } else {
      unpriced.push(p.instrument.ticker);
    }
    if (p.quote.status === "stale" || p.fx.status === "stale") stale.push(p.instrument.ticker);
    if ("marketTimestamp" in p.quote) quoteTimes.push(p.quote.marketTimestamp);
  }
  quoteTimes.sort();
  return {
    valueNok: value.toFixed(),
    openCostNok: openCost.toFixed(),
    pricedCostNok: pricedCost.toFixed(),
    unrealizedNok: unrealized.toFixed(),
    unrealizedPct: pricedCost.greaterThan(0) ? unrealized.dividedBy(pricedCost).times(100).toFixed() : null,
    realizedNok: realized.toFixed(),
    investedNok: invested.toFixed(),
    proceedsNok: proceeds.toFixed(),
    netInvestedNok: invested.minus(proceeds).toFixed(),
    totalReturnNok: realized.plus(unrealized).toFixed(),
    activeCount: positions.filter((p) => p.active).length,
    pricedCount,
    unpricedTickers: unpriced,
    staleTickers: stale,
    latestQuoteAt: quoteTimes.at(-1) ?? null,
    oldestQuoteAt: quoteTimes[0] ?? null,
  };
}

/**
 * Allocation by company. Two denominators: known securities value (`pct`) and, when `cashNok` is known
 * for every selected account, securities + cash (`pctWithCash`, plus a cash slice). Unknown cash is never
 * treated as zero: then the with-cash figures are null.
 */
export function computeAllocation(positions: readonly ScopePosition[], cashNok: string | null = null): Allocation {
  const active = positions.filter((p) => p.active);
  const priced = active.filter((p) => p.valueNok !== null && dec(p.valueNok).greaterThan(0));
  const total = priced.reduce((acc, p) => acc.plus(dec(p.valueNok!)), ZERO);
  const cash = cashNok !== null ? D.max(dec(cashNok), ZERO) : null;
  const withCash = cash !== null ? total.plus(cash) : null;
  const share = (v: Dec) => (withCash && withCash.greaterThan(0) ? v.dividedBy(withCash).times(100).toFixed() : null);
  return {
    cash: cash !== null && withCash!.greaterThan(0) ? { valueNok: cash.toFixed(), pct: share(cash)! } : null,
    slices: total.greaterThan(0)
      ? priced.map((p) => ({
          instrumentId: p.instrument.id,
          ticker: p.instrument.ticker,
          name: p.instrument.name,
          color: p.color,
          valueNok: p.valueNok!,
          pct: dec(p.valueNok!).dividedBy(total).times(100).toFixed(),
          pctWithCash: share(dec(p.valueNok!)),
        }))
      : [],
    totalKnownNok: total.toFixed(),
    complete: priced.length === active.length,
    missingTickers: active.filter((p) => !priced.includes(p)).map((p) => p.instrument.ticker),
  };
}
