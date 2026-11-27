/**
 * Read-side data assembly for the dashboard, company details, reports and research context.
 * All calculations are done by application code (ledger/valuation/history), never by agents.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  accounts,
  companyResearch,
  dailyPrices,
  events,
  fxRates,
  instruments,
  news,
  newsInstruments,
  portfolioAnalyses,
  profiles,
  quotes,
  recommendations,
  researchRuns,
  sources,
  transactions,
} from "../db/schema";
import { buildHistory, type DatedValue, type HistoryPoint } from "../finance/history";
import { buildPositions, compareTx, type LedgerTx, type PositionState } from "../finance/ledger";
import {
  aggregateScope,
  type AccountInfo,
  type Allocation,
  classifyFx,
  classifyQuote,
  computeAllocation,
  computeMetrics,
  type FxInput,
  type InstrumentInfo,
  type QuoteInput,
  type ScopeMetrics,
  type ScopePosition,
} from "../finance/valuation";
import type { AnalysisBody } from "../research/schema";
import type { Scope } from "../validation";
import { transactionFingerprint } from "./fingerprint";
import { toLedgerTx } from "./transactions";

export const SCOPE_LABELS: Record<Scope, { title: string; description: string; name: string }> = {
  darius: { title: "Darius’s portfolio", description: "Managing Darius’s investments", name: "Darius" },
  rona: { title: "Rona’s portfolio", description: "Managing Rona’s investments", name: "Rona" },
  family: { title: "Family overview", description: "Combined family investments · read-only view of Darius and Rona", name: "Family" },
};

function todayUtc(now: Date) {
  return now.toISOString().slice(0, 10);
}

function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export interface LedgerSnapshot {
  txRows: (typeof transactions.$inferSelect)[];
  ledger: LedgerTx[];
  accounts: Map<string, AccountInfo>;
  instruments: Map<string, InstrumentInfo>;
  instrumentOrder: string[];
  positions: Map<string, PositionState>;
  ledgerError: string | null;
}

export function loadLedger(db: Db): LedgerSnapshot {
  const txRows = db.select().from(transactions).all();
  const ledger = txRows.map(toLedgerTx);
  const accRows = db.select().from(accounts).orderBy(asc(accounts.createdAt)).all();
  const instRows = db.select().from(instruments).orderBy(asc(instruments.createdAt), asc(instruments.ticker)).all();
  let positions = new Map<string, PositionState>();
  let ledgerError: string | null = null;
  try {
    positions = buildPositions(ledger);
  } catch (e) {
    ledgerError = (e as Error).message;
  }
  return {
    txRows,
    ledger,
    accounts: new Map(accRows.map((a) => [a.id, { id: a.id, name: a.name, profileId: a.profileId, accountType: a.accountType, broker: a.broker }])),
    instruments: new Map(instRows.map((i) => [i.id, { id: i.id, ticker: i.ticker, mic: i.mic, name: i.name, currency: i.currency, sector: i.sector, country: i.country }])),
    instrumentOrder: instRows.map((i) => i.id),
    positions,
    ledgerError,
  };
}

export function scopeAccountIds(snap: Pick<LedgerSnapshot, "accounts">, scope: Scope): Set<string> {
  return new Set([...snap.accounts.values()].filter((a) => scope === "family" || a.profileId === scope).map((a) => a.id));
}

export function scopeLedger(snap: LedgerSnapshot, scope: Scope): LedgerTx[] {
  const ids = scopeAccountIds(snap, scope);
  return snap.ledger.filter((t) => ids.has(t.accountId));
}

export function currentFingerprints(db: Db): Record<Scope, string> {
  const snap = loadLedger(db);
  return {
    darius: transactionFingerprint(scopeLedger(snap, "darius")),
    rona: transactionFingerprint(scopeLedger(snap, "rona")),
    family: transactionFingerprint(scopeLedger(snap, "family")),
  };
}

export function latestQuotes(db: Db): Map<string, QuoteInput> {
  const rows = db
    .select()
    .from(quotes)
    .where(sql`${quotes.marketTimestamp} = (select max(q2.market_timestamp) from quotes q2 where q2.instrument_id = ${quotes.instrumentId})`)
    .all();
  return new Map(rows.map((q) => [q.instrumentId, q]));
}

export function latestFx(db: Db): Map<string, FxInput> {
  const rows = db
    .select()
    .from(fxRates)
    .where(sql`${fxRates.date} = (select max(f2.date) from fx_rates f2 where f2.currency = ${fxRates.currency})`)
    .all();
  return new Map(rows.map((f) => [f.currency, f]));
}

export function fxAsOf(db: Db, currency: string, date: string) {
  return db
    .select()
    .from(fxRates)
    .where(and(eq(fxRates.currency, currency), sql`${fxRates.date} <= ${date}`))
    .orderBy(desc(fxRates.date))
    .limit(1)
    .get();
}

function closesFor(db: Db, instrumentIds: string[]): Map<string, DatedValue[]> {
  const out = new Map<string, DatedValue[]>();
  if (!instrumentIds.length) return out;
  const rows = db
    .select({ instrumentId: dailyPrices.instrumentId, date: dailyPrices.date, close: dailyPrices.close })
    .from(dailyPrices)
    .where(and(inArray(dailyPrices.instrumentId, instrumentIds), eq(dailyPrices.adjustment, "none")))
    .orderBy(asc(dailyPrices.date))
    .all();
  for (const r of rows) {
    const list = out.get(r.instrumentId) ?? [];
    list.push({ date: r.date, value: r.close });
    out.set(r.instrumentId, list);
  }
  return out;
}

function fxSeries(db: Db, currencies: string[]): Map<string, DatedValue[]> {
  const out = new Map<string, DatedValue[]>();
  const foreign = currencies.filter((c) => c !== "NOK");
  if (!foreign.length) return out;
  const rows = db.select().from(fxRates).where(inArray(fxRates.currency, foreign)).orderBy(asc(fxRates.date)).all();
  for (const r of rows) {
    const list = out.get(r.currency) ?? [];
    list.push({ date: r.date, value: r.rate });
    out.set(r.currency, list);
  }
  return out;
}

export interface RecommendationView {
  id: string;
  action: string;
  rationale: string;
  horizon: string;
  createdAt: string;
  agent: string;
  referencePrice: string | null;
  referenceCurrency: string | null;
  invalidationConditions: string[];
  stale: boolean;
}

export interface PositionView extends ScopePosition {
  recommendation: RecommendationView | null;
}

export interface SourceView {
  key: string;
  url: string;
  title: string | null;
  publisher: string | null;
}

export interface AnalysisView {
  id: string;
  asOf: string;
  horizon: string;
  agent: string;
  model: string | null;
  stale: boolean;
  staleReasons: string[];
  body: AnalysisBody;
  sources: SourceView[];
}

export interface NewsView {
  id: string;
  url: string;
  title: string;
  publisher: string;
  publishedAt: string;
  summary: string;
  relevance: string;
  classification: string;
  tickers: string[];
  topic: string | null;
}

export interface EventView {
  id: string;
  ticker: string | null;
  companyName: string | null;
  type: string;
  title: string;
  date: string;
  time: string | null;
  timezone: string | null;
  status: string;
  sourceUrl: string;
  relevance: string | null;
  isPast: boolean;
}

export interface DashboardView {
  scope: Scope;
  title: string;
  description: string;
  generatedAt: string;
  ledgerError: string | null;
  hasTransactions: boolean;
  positions: PositionView[];
  metrics: ScopeMetrics;
  allocation: Allocation;
  history: { points: HistoryPoint[]; firstTransactionDate: string | null; gapDays: number };
  briefing: {
    analysis: AnalysisView | null;
    largestExposure: { ticker: string; name: string; pct: string; valueNok: string } | null;
  };
  news: NewsView[];
  events: EventView[];
}

function recommendationViews(db: Db, scope: Scope, fingerprint: string): Map<string, RecommendationView> {
  const rows = db
    .select()
    .from(recommendations)
    .where(and(eq(recommendations.scope, scope), sql`${recommendations.instrumentId} is not null`))
    .orderBy(desc(recommendations.createdAt))
    .all();
  const out = new Map<string, RecommendationView>();
  for (const r of rows) {
    if (!r.instrumentId || out.has(r.instrumentId)) continue;
    out.set(r.instrumentId, {
      id: r.id,
      action: r.action,
      rationale: r.rationale,
      horizon: r.horizon,
      createdAt: r.createdAt,
      agent: r.agent,
      referencePrice: r.referencePrice,
      referenceCurrency: r.referenceCurrency,
      invalidationConditions: parseJson<string[]>(r.invalidationConditions, []),
      stale: r.transactionFingerprint !== fingerprint,
    });
  }
  return out;
}

export function loadSources(db: Db, runId: string, keys: string[]): SourceView[] {
  if (!keys.length) return [];
  return db
    .select()
    .from(sources)
    .where(and(eq(sources.runId, runId), inArray(sources.sourceKey, [...new Set(keys)])))
    .all()
    .map((s) => ({ key: s.sourceKey, url: s.url, title: s.title, publisher: s.publisher }));
}

export function latestAnalysis(db: Db, scope: Scope, fingerprint: string, now: Date): AnalysisView | null {
  const row = db.select().from(portfolioAnalyses).where(eq(portfolioAnalyses.scope, scope)).orderBy(desc(portfolioAnalyses.asOf)).limit(1).get();
  if (!row) return null;
  const body = parseJson<AnalysisBody | null>(row.analysis, null);
  if (!body) return null;
  const staleReasons: string[] = [];
  if (row.transactionFingerprint !== fingerprint) staleReasons.push("Transactions changed after this analysis was prepared.");
  if (body.nextReviewDate < todayUtc(now)) staleReasons.push(`Review date ${body.nextReviewDate} has passed.`);
  const keys = [...parseJson<string[]>(row.sources, []), ...body.facts.flatMap((f) => f.sourceIds)];
  return {
    id: row.id,
    asOf: row.asOf,
    horizon: row.horizon,
    agent: row.agent,
    model: row.model,
    stale: staleReasons.length > 0,
    staleReasons,
    body,
    sources: loadSources(db, row.runId, keys),
  };
}

export function newsFor(db: Db, instrumentIds: string[], snap: Pick<LedgerSnapshot, "instruments">, opts: { includeMacro: boolean; limit: number }): NewsView[] {
  const linkRows = db.select().from(newsInstruments).all();
  const tickersByNews = new Map<string, string[]>();
  for (const l of linkRows) {
    const t = snap.instruments.get(l.instrumentId)?.ticker;
    if (!t) continue;
    tickersByNews.set(l.newsId, [...(tickersByNews.get(l.newsId) ?? []), t]);
  }
  const wanted = new Set(instrumentIds);
  const relevantIds = new Set(linkRows.filter((l) => wanted.has(l.instrumentId)).map((l) => l.newsId));
  const rows = db.select().from(news).orderBy(desc(news.publishedAt)).all();
  return rows
    .filter((n) => relevantIds.has(n.id) || (opts.includeMacro && !tickersByNews.has(n.id)))
    .slice(0, opts.limit)
    .map((n) => ({
      id: n.id,
      url: n.canonicalUrl,
      title: n.title,
      publisher: n.publisher,
      publishedAt: n.publishedAt,
      summary: n.summary,
      relevance: n.relevance,
      classification: n.classification,
      tickers: (tickersByNews.get(n.id) ?? []).sort(),
      topic: n.topic,
    }));
}

/**
 * Upcoming and past events for the given instruments (+ macro events). When several imports
 * describe the same (instrument, type) upcoming event, only the most recently retrieved
 * estimate is shown; confirmed events are always shown. History is kept in the database.
 */
export function eventsFor(db: Db, instrumentIds: string[], snap: Pick<LedgerSnapshot, "instruments">, now: Date, opts: { includeMacro: boolean }): EventView[] {
  const conds = [];
  if (instrumentIds.length) conds.push(inArray(events.instrumentId, instrumentIds));
  if (opts.includeMacro) conds.push(isNull(events.instrumentId));
  if (!conds.length) return [];
  const rows = db.select().from(events).where(or(...conds)).orderBy(asc(events.eventDate), asc(events.eventTime)).all();
  const today = todayUtc(now);
  const latestRetrieval = new Map<string, string>();
  for (const e of rows) {
    if (e.eventDate < today) continue;
    const k = `${e.instrumentId ?? "macro"}|${e.type}|${e.instrumentId ? "" : e.title}`;
    if ((latestRetrieval.get(k) ?? "") < e.retrievedAt) latestRetrieval.set(k, e.retrievedAt);
  }
  const seen = new Set<string>();
  return rows
    .filter((e) => {
      const isPast = e.eventDate < today;
      if (isPast) return true;
      const k = `${e.instrumentId ?? "macro"}|${e.type}|${e.instrumentId ? "" : e.title}`;
      if (e.status === "estimated" && e.retrievedAt !== latestRetrieval.get(k)) return false;
      const dedupe = `${k}|${e.eventDate}|${e.title.toLowerCase()}`;
      if (seen.has(dedupe)) return false;
      seen.add(dedupe);
      return true;
    })
    .map((e) => {
      const inst = e.instrumentId ? snap.instruments.get(e.instrumentId) : null;
      return {
        id: e.id,
        ticker: inst?.ticker ?? null,
        companyName: inst?.name ?? null,
        type: e.type,
        title: e.title,
        date: e.eventDate,
        time: e.eventTime,
        timezone: e.timezone,
        status: e.status,
        sourceUrl: e.sourceUrl,
        relevance: e.relevance,
        isPast: e.eventDate < today,
      };
    });
}

export function buildDashboard(db: Db, scope: Scope, now = new Date(), snap = loadLedger(db)): DashboardView {
  const accountIds = scopeAccountIds(snap, scope);
  const ledger = snap.ledger.filter((t) => accountIds.has(t.accountId));
  const fingerprint = transactionFingerprint(ledger);
  const scoped = aggregateScope({
    positions: snap.positions.values(),
    accountIds,
    accounts: snap.accounts,
    instruments: snap.instruments,
    instrumentOrder: snap.instrumentOrder,
    quotes: latestQuotes(db),
    fx: latestFx(db),
    now,
  });
  const recs = recommendationViews(db, scope, fingerprint);
  const positions: PositionView[] = scoped.map((p) => ({ ...p, recommendation: recs.get(p.instrument.id) ?? null }));
  const metrics = computeMetrics(positions);
  const allocation = computeAllocation(positions);
  const instrumentIds = [...new Set(ledger.map((t) => t.instrumentId))];
  const history = buildHistory({
    txs: ledger,
    instrumentCurrency: new Map(instrumentIds.map((id) => [id, snap.instruments.get(id)?.currency ?? "???"])),
    instrumentTicker: new Map(instrumentIds.map((id) => [id, snap.instruments.get(id)?.ticker ?? id])),
    closes: closesFor(db, instrumentIds),
    fx: fxSeries(db, [...new Set(instrumentIds.map((id) => snap.instruments.get(id)?.currency ?? "NOK"))]),
    today: todayUtc(now),
  });
  const activeIds = positions.filter((p) => p.active).map((p) => p.instrument.id);
  const largest = [...allocation.slices].sort((a, b) => Number(b.pct) - Number(a.pct))[0];
  const labels = SCOPE_LABELS[scope];
  return {
    scope,
    title: labels.title,
    description: labels.description,
    generatedAt: now.toISOString(),
    ledgerError: snap.ledgerError,
    hasTransactions: ledger.length > 0,
    positions,
    metrics,
    allocation,
    history: { points: history.points, firstTransactionDate: history.firstTransactionDate, gapDays: history.gapDays },
    briefing: {
      analysis: latestAnalysis(db, scope, fingerprint, now),
      largestExposure: largest ? { ticker: largest.ticker, name: largest.name, pct: largest.pct, valueNok: largest.valueNok } : null,
    },
    news: newsFor(db, activeIds, snap, { includeMacro: activeIds.length > 0, limit: 12 }),
    events: eventsFor(db, activeIds, snap, now, { includeMacro: activeIds.length > 0 }),
  };
}

export interface TransactionView {
  id: string;
  profileId: string;
  ownerName: string;
  accountId: string;
  accountName: string;
  accountType: string;
  instrumentId: string;
  ticker: string;
  type: "BUY" | "SELL";
  executedAt: string;
  sequence: number;
  quantity: string;
  price: string;
  currency: string;
  feeAmount: string;
  feeCurrency: string;
  fxRate: string;
  fxSource: string;
  brokerReference: string | null;
  notes: string | null;
  updatedAt: string;
}

export function transactionViews(db: Db, snap: LedgerSnapshot, scope: Scope, instrumentId?: string): TransactionView[] {
  const ids = scopeAccountIds(snap, scope);
  const names = new Map(db.select().from(profiles).all().map((p) => [p.id, p.displayName]));
  return snap.txRows
    .filter((t) => ids.has(t.accountId) && (!instrumentId || t.instrumentId === instrumentId))
    .sort((a, b) => -compareTx(a, b))
    .map((t) => {
      const acc = snap.accounts.get(t.accountId)!;
      return {
        id: t.id,
        profileId: acc.profileId,
        ownerName: names.get(acc.profileId) ?? acc.profileId,
        accountId: t.accountId,
        accountName: acc.name,
        accountType: acc.accountType,
        instrumentId: t.instrumentId,
        ticker: snap.instruments.get(t.instrumentId)?.ticker ?? "?",
        type: t.type,
        executedAt: t.executedAt,
        sequence: t.sequence,
        quantity: t.quantity,
        price: t.price,
        currency: t.currency,
        feeAmount: t.feeAmount,
        feeCurrency: t.feeCurrency,
        fxRate: t.fxRate,
        fxSource: t.fxSource,
        brokerReference: t.brokerReference,
        notes: t.notes,
        updatedAt: t.updatedAt,
      };
    });
}

export interface InstrumentDetail {
  scope: Scope;
  instrument: InstrumentInfo & { isin: string | null };
  position: PositionView | null;
  quote: (QuoteInput & { status: string }) | null;
  fx: { status: string; rate: string | null; date: string | null };
  closes: { date: string; close: number }[];
  research: {
    asOf: string;
    summary: string;
    evidence: { statement: string; sourceIds: string[] }[];
    risks: string[];
    catalysts: string[];
    agent: string;
    model: string | null;
    sources: SourceView[];
  } | null;
  recommendations: RecommendationView[];
  news: NewsView[];
  events: EventView[];
  transactions: TransactionView[];
}

export function buildInstrumentDetail(db: Db, scope: Scope, instrumentId: string, now = new Date()): InstrumentDetail | null {
  const inst = db.select().from(instruments).where(eq(instruments.id, instrumentId)).get();
  if (!inst) return null;
  const snap = loadLedger(db);
  const dash = buildDashboard(db, scope, now, snap);
  const position = dash.positions.find((p) => p.instrument.id === instrumentId) ?? null;
  const q = latestQuotes(db).get(instrumentId) ?? null;
  const fxRow = latestFx(db).get(inst.currency);
  const fxStatus = classifyFx(inst.currency, fxRow, now);
  const research = db.select().from(companyResearch).where(eq(companyResearch.instrumentId, instrumentId)).orderBy(desc(companyResearch.asOf)).limit(1).get();
  const fingerprint = transactionFingerprint(scopeLedger(snap, scope));
  const recRows = db
    .select()
    .from(recommendations)
    .where(and(eq(recommendations.scope, scope), eq(recommendations.instrumentId, instrumentId)))
    .orderBy(desc(recommendations.createdAt))
    .limit(20)
    .all();
  const closes = closesFor(db, [instrumentId]).get(instrumentId) ?? [];
  return {
    scope,
    instrument: { id: inst.id, ticker: inst.ticker, mic: inst.mic, name: inst.name, currency: inst.currency, sector: inst.sector, country: inst.country, isin: inst.isin },
    position,
    quote: q ? { ...q, status: classifyQuote(q, inst.currency, now) } : null,
    fx: { status: fxStatus, rate: inst.currency === "NOK" ? "1" : (fxRow?.rate ?? null), date: fxRow?.date ?? null },
    closes: closes.map((c) => ({ date: c.date, close: Number(c.value) })),
    research: research
      ? (() => {
          const evidence = parseJson<{ statement: string; sourceIds: string[] }[]>(research.evidence, []);
          return {
            asOf: research.asOf,
            summary: research.summary,
            evidence,
            risks: parseJson<string[]>(research.risks, []),
            catalysts: parseJson<string[]>(research.catalysts, []),
            agent: research.agent,
            model: research.model,
            sources: loadSources(db, research.runId, [...parseJson<string[]>(research.sources, []), ...evidence.flatMap((e) => e.sourceIds)]),
          };
        })()
      : null,
    recommendations: recRows.map((r) => ({
      id: r.id,
      action: r.action,
      rationale: r.rationale,
      horizon: r.horizon,
      createdAt: r.createdAt,
      agent: r.agent,
      referencePrice: r.referencePrice,
      referenceCurrency: r.referenceCurrency,
      invalidationConditions: parseJson<string[]>(r.invalidationConditions, []),
      stale: r.transactionFingerprint !== fingerprint,
    })),
    news: newsFor(db, [instrumentId], snap, { includeMacro: false, limit: 10 }),
    events: eventsFor(db, [instrumentId], snap, now, { includeMacro: false }),
    transactions: transactionViews(db, snap, scope, instrumentId),
  };
}

export interface ResearchStatus {
  lastRun: { id: string; agent: string; model: string | null; finishedAt: string; warnings: string[] } | null;
  runCount: number;
  coverage: { ticker: string; name: string; quoteStatus: string; marketTimestamp: string | null; fxStatus: string; hasResearch: boolean }[];
  analyses: { scope: Scope; asOf: string | null; stale: boolean }[];
}

export function researchStatus(db: Db, now = new Date()): ResearchStatus {
  const last = db.select().from(researchRuns).orderBy(desc(researchRuns.finishedAt)).limit(1).get();
  const runCount = db.select({ c: sql<number>`count(*)` }).from(researchRuns).get()?.c ?? 0;
  const snap = loadLedger(db);
  const fps = {
    darius: transactionFingerprint(scopeLedger(snap, "darius")),
    rona: transactionFingerprint(scopeLedger(snap, "rona")),
    family: transactionFingerprint(scopeLedger(snap, "family")),
  };
  const family = buildDashboard(db, "family", now, snap);
  const researched = new Set(db.select({ id: companyResearch.instrumentId }).from(companyResearch).all().map((r) => r.id));
  return {
    lastRun: last ? { id: last.id, agent: last.agent, model: last.model, finishedAt: last.finishedAt, warnings: parseJson<string[]>(last.warnings, []) } : null,
    runCount,
    coverage: family.positions
      .filter((p) => p.active)
      .map((p) => ({
        ticker: p.instrument.ticker,
        name: p.instrument.name,
        quoteStatus: p.quote.status,
        marketTimestamp: "marketTimestamp" in p.quote ? p.quote.marketTimestamp : null,
        fxStatus: p.fx.status,
        hasResearch: researched.has(p.instrument.id),
      })),
    analyses: (["darius", "rona", "family"] as const).map((scope) => {
      const a = latestAnalysis(db, scope, fps[scope], now);
      return { scope, asOf: a?.asOf ?? null, stale: a ? a.stale : true };
    }),
  };
}

export function listInstruments(db: Db) {
  return db.select().from(instruments).orderBy(asc(instruments.ticker)).all();
}

export function listAccounts(db: Db) {
  return db.select().from(accounts).orderBy(asc(accounts.name)).all();
}
