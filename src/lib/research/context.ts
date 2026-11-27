/**
 * Read-only research context for coding agents. Deliberately minimal: no transaction history,
 * no account names or brokers, no broker references, no notes. Absolute NOK amounts are only
 * included with --include-amounts.
 */
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { dailyPrices, profiles, watchlist, instruments } from "../db/schema";
import { dec } from "../finance/decimal";
import type { Scope } from "../validation";
import { buildDashboard, latestFx, latestQuotes, loadLedger, scopeLedger } from "../services/dashboard-data";
import { transactionFingerprint } from "../services/fingerprint";
import { SCHEMA_VERSION } from "./schema";

export function exportResearchContext(db: Db, opts: { includeAmounts?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const snap = loadLedger(db);
  const q = latestQuotes(db);
  const fx = latestFx(db);
  const scopes: Scope[] = ["darius", "rona", "family"];
  const dashboards = Object.fromEntries(scopes.map((s) => [s, buildDashboard(db, s, now, snap)])) as Record<Scope, ReturnType<typeof buildDashboard>>;
  const activeFamily = dashboards.family.positions.filter((p) => p.active);
  const heldBy = (instrumentId: string) =>
    (["darius", "rona"] as const).filter((s) => dashboards[s].positions.some((p) => p.active && p.instrument.id === instrumentId));
  const lastClose = (instrumentId: string) =>
    db.select({ date: dailyPrices.date }).from(dailyPrices).where(eq(dailyPrices.instrumentId, instrumentId)).orderBy(desc(dailyPrices.date)).limit(1).get()?.date ?? null;

  const watch = db.select().from(watchlist).all();
  const instById = new Map(db.select().from(instruments).all().map((i) => [i.id, i]));
  const prefs = Object.fromEntries(db.select().from(profiles).all().map((p) => [p.id, JSON.parse(p.preferences || "{}")]));

  const portfolio = (scope: Scope) => {
    const d = dashboards[scope];
    const total = dec(d.metrics.valueNok);
    return {
      transactionFingerprint: transactionFingerprint(scopeLedger(snap, scope)),
      activeCount: d.metrics.activeCount,
      pricedCount: d.metrics.pricedCount,
      unpricedTickers: d.metrics.unpricedTickers,
      unrealizedPct: d.metrics.unrealizedPct ? dec(d.metrics.unrealizedPct).toDecimalPlaces(2).toNumber() : null,
      preferences: scope === "family" ? null : (prefs[scope] ?? {}),
      positions: d.positions
        .filter((p) => p.active)
        .map((p) => ({
          ticker: p.instrument.ticker,
          mic: p.instrument.mic,
          currency: p.instrument.currency,
          weightPctOfPriced: p.valueNok && total.greaterThan(0) ? dec(p.valueNok).dividedBy(total).times(100).toDecimalPlaces(2).toNumber() : null,
          unrealizedPct: p.unrealizedPct ? dec(p.unrealizedPct).toDecimalPlaces(2).toNumber() : null,
          ...(opts.includeAmounts ? { valueNok: p.valueNok, openCostNok: p.costNok, quantity: p.quantity } : {}),
        })),
      ...(opts.includeAmounts ? { valueNok: d.metrics.valueNok, openCostNok: d.metrics.openCostNok, realizedNok: d.metrics.realizedNok } : {}),
      latestAnalysisAsOf: d.briefing.analysis?.asOf ?? null,
    };
  };

  return {
    contextVersion: 1,
    bundleSchemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    baseCurrency: "NOK",
    privacy:
      "Private household data. Do not paste this file or position details into external websites or search queries. Search only by public company identifiers.",
    instruments: activeFamily.map((p) => {
      const quote = q.get(p.instrument.id);
      const full = instById.get(p.instrument.id);
      return {
        ticker: p.instrument.ticker,
        mic: p.instrument.mic,
        name: p.instrument.name,
        currency: p.instrument.currency,
        isin: full?.isin ?? null,
        sector: p.instrument.sector,
        country: p.instrument.country,
        heldBy: heldBy(p.instrument.id),
        latestQuote: quote ? { price: quote.price, marketTimestamp: quote.marketTimestamp, provider: quote.provider, quoteType: quote.quoteType } : null,
        latestDailyClose: lastClose(p.instrument.id),
        firstTransactionDate: snap.ledger.filter((t) => t.instrumentId === p.instrument.id).map((t) => t.executedAt.slice(0, 10)).sort()[0] ?? null,
      };
    }),
    watchlist: watch.map((w) => {
      const i = instById.get(w.instrumentId);
      return { ticker: i?.ticker, mic: i?.mic, name: i?.name, currency: i?.currency, profile: w.profileId, notes: w.notes };
    }),
    fx: [...new Set(activeFamily.map((p) => p.instrument.currency).filter((c) => c !== "NOK"))].map((c) => ({
      currency: c,
      latestDate: fx.get(c)?.date ?? null,
    })),
    portfolios: { darius: portfolio("darius"), rona: portfolio("rona"), family: portfolio("family") },
  };
}
