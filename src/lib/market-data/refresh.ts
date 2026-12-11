/**
 * One-click market-data refresh: fetches latest prices, missing daily closes and NOK FX rates
 * from public sources (see ./sources.ts) and imports them through the normal research importer,
 * so the usual validation, provenance and "newer data is never overwritten" rules apply.
 *
 * Only shared market data is written (quotes, daily_prices, fx_rates, research_runs).
 * Nothing is sent to the sources except public tickers, order-book IDs and currency codes.
 */
import type { Db } from "../db/client";
import { dec } from "../finance/decimal";
import { exportResearchContext } from "../research/context";
import { importBundle, type ImportReport } from "../research/importer";
import type { ResearchBundle } from "../research/schema";
import { addDays, fetchFx, fetchSeries, localDate, type Bar, type Fetch } from "./sources";

export const REFRESH_AGENT = "familyfolio-refresh";
/** Moves larger than this vs the previous price are imported with a warning. */
const WARN_MOVE = dec("0.30");
/** History window always fetched so a closing quote is available even when no new bar is due. */
const LOOKBACK_DAYS = 10;
const CONCURRENCY = 3;

export interface RefreshResult {
  ok: boolean;
  runId: string | null;
  checked: string[];
  skipped: { ticker: string; reason: string }[];
  fxCurrencies: string[];
  warnings: string[];
  errors: string[];
  counts: ImportReport["counts"];
}

type Raw = Omit<ResearchBundle, "registerInstruments" | "news" | "events" | "companyResearch" | "portfolioAnalyses" | "recommendations" | "sources"> & Record<string, unknown>;

function relMove(from: string, to: string) {
  return dec(to).minus(from).dividedBy(from).abs();
}

/** True when one price is within 3 % of a whole multiple (≥ 2) of the other, as after a split. */
export function looksLikeSplit(from: string, to: string): boolean {
  const a = dec(from), b = dec(to);
  const ratio = a.greaterThan(b) ? a.dividedBy(b) : b.dividedBy(a);
  const n = ratio.toDecimalPlaces(0);
  return n.greaterThanOrEqualTo(2) && ratio.minus(n).abs().dividedBy(n).lessThan("0.03");
}

function pct(from: string, to: string) {
  const p = dec(to).minus(from).dividedBy(from).times(100).toDecimalPlaces(1);
  return `${p.greaterThan(0) ? "+" : ""}${p.toFixed()} %`;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export async function buildRefreshBundle(db: Db, opts: { fetch?: Fetch; now?: Date } = {}) {
  const fetchFn = opts.fetch ?? fetch;
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const ctx = exportResearchContext(db, { now });
  const runId = `auto-prices-${nowIso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  const bundle: Raw = { schemaVersion: 1, runId, agent: REFRESH_AGENT, model: null, generatedAt: nowIso, scope: "prices (automatic refresh)", quotes: [], historicalPrices: [], fxRates: [], warnings: [] };
  const checked: string[] = [];
  const skipped: { ticker: string; reason: string }[] = [];

  await mapLimit(ctx.instruments, CONCURRENCY, async (inst) => {
    const label = `${inst.ticker} (${inst.mic})`;
    const newFrom = inst.latestDailyClose ? addDays(inst.latestDailyClose, 1) : (inst.firstTransactionDate ?? addDays(nowIso.slice(0, 10), -LOOKBACK_DAYS));
    const lookback = addDays(nowIso.slice(0, 10), -LOOKBACK_DAYS);
    const from = newFrom < lookback ? newFrom : lookback;
    try {
      const series = await fetchSeries(fetchFn, { ticker: inst.ticker, mic: inst.mic, currency: inst.currency, isin: inst.isin }, from, now);
      const ref = inst.latestQuote?.price ?? null;

      const q = series.quote;
      const newBars: Bar[] = series.bars.filter((b) => b.date >= newFrom);

      // Split / bad-data guard: every new day-over-day step, then the live quote vs the last close.
      // A step whose ratio is close to a whole number (2:1, 1:10, …) looks like a split: splits must be
      // recorded in the ledger first, so the instrument is skipped. Other large moves get a warning.
      const steps: { from: string; to: string; what: string }[] = [];
      let prev: string | null = series.bars.find((b) => b.date < newFrom) ? null : ref;
      for (const b of series.bars) {
        if (prev && b.date >= newFrom) steps.push({ from: prev, to: b.close, what: `close ${b.close} on ${b.date}` });
        prev = b.close;
      }
      if (q && prev && q.price !== prev) steps.push({ from: prev, to: q.price, what: `price ${q.price}` });
      for (const s of steps) {
        if (looksLikeSplit(s.from, s.to)) {
          throw new SkipError(`${s.what} is ${pct(s.from, s.to)} vs the previous ${s.from}; looks like a stock split — record the split first, then refresh again`);
        }
        if (relMove(s.from, s.to).greaterThan(WARN_MOVE)) bundle.warnings.push(`${label}: ${s.what} ${inst.currency} is ${pct(s.from, s.to)} vs the previous ${s.from} (${series.provider}).`);
      }

      if (!q && !newBars.length) throw new SkipError("the source returned no prices");
      if (q && !(inst.latestQuote && Date.parse(inst.latestQuote.marketTimestamp) >= Date.parse(q.marketTimestamp))) {
        bundle.quotes.push({
          instrument: { ticker: inst.ticker, mic: inst.mic },
          price: q.price,
          currency: inst.currency,
          marketTimestamp: q.marketTimestamp,
          retrievedAt: nowIso,
          provider: q.provider,
          sourceUrl: q.sourceUrl,
          quoteType: q.quoteType,
          session: q.session,
          delayMinutes: null,
        });
      }
      if (newBars.length) {
        bundle.historicalPrices.push({
          instrument: { ticker: inst.ticker, mic: inst.mic },
          currency: inst.currency,
          adjustment: "none",
          provider: series.provider,
          sourceUrl: series.sourceUrl,
          retrievedAt: nowIso,
          bars: newBars,
        });
      }
      checked.push(inst.ticker);
    } catch (e) {
      const reason = e instanceof SkipError ? e.message : `could not fetch: ${(e as Error).message}`;
      skipped.push({ ticker: inst.ticker, reason });
      bundle.warnings.push(`${label}: ${reason}. Stored data kept.`);
    }
  });

  // FX: one Norges Bank request for all currencies, from the oldest gap.
  const fxCurrencies: string[] = [];
  if (ctx.fx.length) {
    const today = localDate(now, "Europe/Oslo");
    const earliestTx = ctx.instruments.map((i) => i.firstTransactionDate).filter((d): d is string => !!d).sort()[0] ?? addDays(today, -LOOKBACK_DAYS);
    const from = ctx.fx.map((f) => (f.latestDate ? addDays(f.latestDate, 1) : earliestTx)).sort()[0]!;
    if (from <= today) {
      try {
        const wanted = new Map(ctx.fx.map((f) => [f.currency, f.latestDate]));
        const { rates, url } = await fetchFx(fetchFn, [...wanted.keys()], from, today);
        for (const r of rates) {
          const latest = wanted.get(r.currency);
          if (!wanted.has(r.currency) || (latest && r.date <= latest)) continue;
          bundle.fxRates.push({ currency: r.currency, date: r.date, nokPerUnit: r.nokPerUnit, provider: "Norges Bank", sourceUrl: url, retrievedAt: nowIso });
          if (!fxCurrencies.includes(r.currency)) fxCurrencies.push(r.currency);
        }
      } catch (e) {
        bundle.warnings.push(`FX: could not fetch Norges Bank rates: ${(e as Error).message}. Stored rates kept.`);
      }
    }
  }

  bundle.quotes.sort((a, b) => a.instrument.ticker.localeCompare(b.instrument.ticker));
  bundle.historicalPrices.sort((a, b) => a.instrument.ticker.localeCompare(b.instrument.ticker));
  return { bundle, checked: checked.sort(), skipped: skipped.sort((a, b) => a.ticker.localeCompare(b.ticker)), fxCurrencies: fxCurrencies.sort() };
}

class SkipError extends Error {}

/** Fetches and imports. With `dryRun` everything is validated but nothing is written. */
export async function refreshMarketData(db: Db, opts: { fetch?: Fetch; now?: Date; dryRun?: boolean } = {}): Promise<RefreshResult> {
  const now = opts.now ?? new Date();
  const { bundle, checked, skipped, fxCurrencies } = await buildRefreshBundle(db, { ...opts, now });
  const base = { runId: bundle.runId, checked, skipped, fxCurrencies };
  if (!bundle.quotes.length && !bundle.historicalPrices.length && !bundle.fxRates.length) {
    const nothingFailed = skipped.length === 0 && !bundle.warnings.some((w) => w.startsWith("FX:"));
    return { ...base, ok: nothingFailed, runId: null, warnings: [...bundle.warnings, "No new prices or FX rates were available; nothing was imported."], errors: [], counts: {} };
  }
  const report = importBundle(db, bundle, { now, dryRun: opts.dryRun });
  return { ...base, ok: report.ok, warnings: report.warnings.map((w) => w.replace(/^Agent warning: /, "")), errors: report.errors, counts: report.counts };
}
