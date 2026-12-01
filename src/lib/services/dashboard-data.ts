/**
 * Read-side data assembly for the dashboard, company details, reports and research context.
 * All calculations are done by application code (ledger/valuation/history), never by agents.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  accounts,
  cashTransactions,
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
import { buildCashFlows, CASH_TYPE_LABEL, type CashBreakdown, type CashFlow, type CashTx, osloDate, scopeCash } from "../finance/cash";
import { buildHistory, type DatedValue, type HistoryPoint } from "../finance/history";
import { buildPositions, compareTx, type LedgerTx, type PositionState } from "../finance/ledger";
import { buildYearly, type YearRow } from "../finance/yearly";
import { type Dec, dec } from "../finance/decimal";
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
import { toCashTx } from "./cash";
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
  cash: CashTx[];
  /** Cash movements of every account (trades' cash legs + cash transactions); empty when the ledger is invalid. */
  cashFlows: CashFlow[];
  profileNames: Map<string, string>;
}

export function loadLedger(db: Db): LedgerSnapshot {
  const txRows = db.select().from(transactions).all();
  const ledger = txRows.map(toLedgerTx);
  const accRows = db.select().from(accounts).orderBy(asc(accounts.createdAt)).all();
  const instRows = db.select().from(instruments).orderBy(asc(instruments.createdAt), asc(instruments.ticker)).all();
  const cash = db.select().from(cashTransactions).all().map(toCashTx);
  let positions = new Map<string, PositionState>();
  let ledgerError: string | null = null;
  let cashFlows: CashFlow[] = [];
  try {
    positions = buildPositions(ledger);
    cashFlows = buildCashFlows({ cash, trades: ledger, instrumentMic: new Map(instRows.map((i) => [i.id, i.mic])) });
  } catch (e) {
    ledgerError = (e as Error).message;
  }
  return {
    cash,
    cashFlows,
    profileNames: new Map(db.select().from(profiles).all().map((p) => [p.id, p.displayName])),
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

export interface CashFlowView {
  id: string;
  accountId: string;
  accountName: string;
  kind: CashFlow["kind"];
  /** e.g. "Dividend", "Buy TSLA", "Transfer out". */
  label: string;
  bookedDate: string;
  valueDate: string;
  amountNok: string;
  pending: boolean;
  estimatedDate: boolean;
  /** A transfer whose other leg is also in this view (moves money between the selected accounts). */
  internal: boolean;
  notes: string | null;
}

export interface AccountOverview {
  id: string;
  name: string;
  accountType: string;
  broker: string | null;
  ownerName: string;
  /** Known market value of the account's holdings. */
  securitiesNok: string;
  securitiesComplete: boolean;
  cashTracked: boolean;
  cashTrackedFrom: string | null;
  settledCashNok: string | null;
  pendingCashNok: string | null;
  /** securities + settled + pending; null while the cash is unknown. */
  totalNok: string | null;
  firstNegative: { date: string; balanceNok: string } | null;
  cashError: string | null;
}

export interface CashView {
  /** Every selected account has a verified opening balance. */
  complete: boolean;
  untrackedAccounts: string[];
  trackedFrom: string | null;
  settledNok: string | null;
  pendingNok: string | null;
  /** settled + pending. */
  totalNok: string | null;
  breakdown: CashBreakdown | null;
  /** Newest first. */
  flows: CashFlowView[];
  pending: CashFlowView[];
  unclassifiedCount: number;
  warnings: string[];
}

export interface TotalsView {
  /** Known securities value (same as metrics.valueNok). */
  securitiesNok: string;
  settledCashNok: string | null;
  pendingCashNok: string | null;
  /** securities + settled cash + pending settlements; null when no selected account has cash tracked. */
  totalNok: string | null;
  /** False when some holdings are unpriced or some account's cash is unknown. */
  complete: boolean;
}

export interface AccountOption {
  id: string;
  label: string;
  accountType: string;
}

export interface DashboardView {
  scope: Scope;
  /** The single account this view is limited to, or null for every account in the portfolio. */
  accountId: string | null;
  accountName: string | null;
  /** Accounts of the portfolio (for the account selector). */
  accountOptions: AccountOption[];
  accounts: AccountOverview[];
  cash: CashView;
  totals: TotalsView;
  title: string;
  description: string;
  generatedAt: string;
  ledgerError: string | null;
  hasTransactions: boolean;
  positions: PositionView[];
  metrics: ScopeMetrics;
  allocation: Allocation;
  history: { points: HistoryPoint[]; firstTransactionDate: string | null; gapDays: number };
  /** Realized/unrealized P/L per calendar year, newest first. Empty when the ledger is invalid. */
  yearly: YearRow[];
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

const TRADE_LABEL: Record<string, string> = { BUY: "Buy", SELL: "Sale", CASH_DISTRIBUTION: "Cash distribution", CASH_IN_LIEU: "Fraction paid" };

function accountLabel(snap: LedgerSnapshot, scope: Scope, id: string): string {
  const a = snap.accounts.get(id)!;
  return scope === "family" ? `${snap.profileNames.get(a.profileId) ?? a.profileId} · ${a.name}` : a.name;
}

/** Cash, account overview and totals for the selected accounts. */
function cashAndAccounts(snap: LedgerSnapshot, scope: Scope, accountIds: Set<string>, positions: readonly ScopePosition[], today: string) {
  const ids = [...snap.accounts.keys()].filter((id) => accountIds.has(id));
  const sc = scopeCash(snap.cashFlows, ids, today);
  const internalIds = new Set<string>();
  const legs = new Map<string, number>();
  for (const a of sc.accounts) for (const f of a.flows) if (f.transferId) legs.set(f.transferId, (legs.get(f.transferId) ?? 0) + 1);
  for (const [t, n] of legs) if (n >= 2) internalIds.add(t);
  const flowView = (f: CashFlow): CashFlowView => ({
    id: f.id,
    accountId: f.accountId,
    accountName: accountLabel(snap, scope, f.accountId),
    kind: f.kind,
    label: f.kind === "TRADE" ? `${TRADE_LABEL[f.tradeType ?? ""] ?? f.tradeType} ${snap.instruments.get(f.instrumentId ?? "")?.ticker ?? ""}`.trim() : CASH_TYPE_LABEL[f.kind],
    bookedDate: f.bookedDate,
    valueDate: f.valueDate,
    amountNok: f.amount.toFixed(2),
    pending: f.valueDate > today,
    estimatedDate: f.estimatedDate,
    internal: !!f.transferId && internalIds.has(f.transferId),
    notes: f.notes,
  });
  const flows = sc.accounts.flatMap((a) => a.flows).sort((a, b) => b.bookedDate.localeCompare(a.bookedDate) || b.valueDate.localeCompare(a.valueDate) || b.id.localeCompare(a.id)).map(flowView);
  // Securities per account: each account's share of the instrument's value.
  const secByAccount = new Map<string, { value: Dec; complete: boolean }>();
  for (const id of ids) secByAccount.set(id, { value: dec(0), complete: true });
  for (const p of positions) {
    if (!p.active) continue;
    for (const slice of p.accounts) {
      const s = secByAccount.get(slice.accountId);
      if (!s || !dec(slice.quantity).greaterThan(0)) continue;
      if (p.valueNok === null) s.complete = false;
      else s.value = s.value.plus(dec(p.valueNok).times(dec(slice.quantity)).dividedBy(dec(p.quantity)));
    }
  }
  const accountsOverview: AccountOverview[] = sc.accounts.map((c) => {
    const a = snap.accounts.get(c.accountId)!;
    const sec = secByAccount.get(c.accountId)!;
    return {
      id: a.id,
      name: accountLabel(snap, scope, a.id),
      accountType: a.accountType,
      broker: a.broker,
      ownerName: snap.profileNames.get(a.profileId) ?? a.profileId,
      securitiesNok: sec.value.toFixed(2),
      securitiesComplete: sec.complete,
      cashTracked: c.tracked,
      cashTrackedFrom: c.trackedFrom,
      settledCashNok: c.settledNok,
      pendingCashNok: c.pendingNok,
      totalNok: c.totalNok !== null ? sec.value.plus(dec(c.totalNok)).toFixed(2) : null,
      firstNegative: c.firstNegative,
      cashError: c.error,
    };
  });
  const warnings: string[] = [];
  for (const a of accountsOverview) {
    if (a.cashError) warnings.push(`${a.name}: ${a.cashError}`);
    else if (!a.cashTracked) warnings.push(`${a.name}: cash is not tracked (no opening balance), so its cash is unknown and not counted as zero.`);
    if (a.firstNegative) warnings.push(`${a.name}: the cash balance goes below zero on ${a.firstNegative.date} (${a.firstNegative.balanceNok} NOK). A deposit or another movement is probably missing.`);
  }
  const unclassified = sc.accounts.reduce((n, a) => n + a.unclassifiedCount, 0);
  if (unclassified) warnings.push(`${unclassified} cash movement${unclassified > 1 ? "s are" : " is"} not classified yet (counted in the balance, not as income).`);
  const pending = flows.filter((f) => f.pending).reverse();
  if (pending.some((f) => f.estimatedDate)) warnings.push("Some pending settlement dates are estimated (T+1 US, T+2 other markets, weekdays only).");
  const cash: CashView = {
    complete: sc.complete,
    untrackedAccounts: accountsOverview.filter((a) => !a.cashTracked).map((a) => a.name),
    trackedFrom: sc.trackedFrom,
    settledNok: sc.settledNok,
    pendingNok: sc.pendingNok,
    totalNok: sc.totalNok,
    breakdown: sc.breakdown,
    flows,
    pending,
    unclassifiedCount: unclassified,
    warnings,
  };
  return { cash, accountsOverview, ids };
}

/**
 * Dashboard data for a portfolio, or for one of its accounts when `accountId` is given (an id outside
 * the portfolio is ignored). Holdings, value, P/L, allocation, chart, yearly returns and cash all
 * follow the same account selection.
 */
export function buildDashboard(db: Db, scope: Scope, now = new Date(), snap = loadLedger(db), accountId: string | null = null): DashboardView {
  const scopeIds = scopeAccountIds(snap, scope);
  const account = accountId && scopeIds.has(accountId) ? accountId : null;
  const accountIds = account ? new Set([account]) : scopeIds;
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
  const { cash, accountsOverview, ids: selectedIds } = cashAndAccounts(snap, scope, accountIds, positions, osloDate(now));
  const allocation = computeAllocation(positions, cash.totalNok !== null && cash.complete ? cash.totalNok : null);
  const totals: TotalsView = {
    securitiesNok: metrics.valueNok,
    settledCashNok: cash.settledNok,
    pendingCashNok: cash.pendingNok,
    totalNok: cash.totalNok !== null ? dec(metrics.valueNok).plus(dec(cash.totalNok)).toFixed(2) : null,
    complete: cash.complete && metrics.unpricedTickers.length === 0,
  };
  const instrumentIds = [...new Set(ledger.map((t) => t.instrumentId))];
  const closes = closesFor(db, instrumentIds);
  const fx = fxSeries(db, [...new Set(instrumentIds.map((id) => snap.instruments.get(id)?.currency ?? "NOK"))]);
  const history = buildHistory({
    txs: ledger,
    instrumentCurrency: new Map(instrumentIds.map((id) => [id, snap.instruments.get(id)?.currency ?? "???"])),
    instrumentTicker: new Map(instrumentIds.map((id) => [id, snap.instruments.get(id)?.ticker ?? id])),
    closes,
    fx,
    today: todayUtc(now),
  });
  const currentUnitNok = new Map<string, Dec>();
  for (const p of positions) {
    if (p.active && p.valueNok !== null && dec(p.quantity).greaterThan(0)) currentUnitNok.set(p.instrument.id, dec(p.valueNok).dividedBy(dec(p.quantity)));
  }
  const yearly = snap.ledgerError
    ? []
    : buildYearly({
        txs: ledger,
        instruments: new Map(instrumentIds.map((id) => {
          const i = snap.instruments.get(id);
          return [id, { ticker: i?.ticker ?? id, name: i?.name ?? "", currency: i?.currency ?? "???" }];
        })),
        closes,
        fx,
        currentUnitNok,
        today: todayUtc(now),
      });
  const activeIds = positions.filter((p) => p.active).map((p) => p.instrument.id);
  const largest = [...allocation.slices].sort((a, b) => Number(b.pct) - Number(a.pct))[0];
  const labels = SCOPE_LABELS[scope];
  return {
    scope,
    accountId: account,
    accountName: account ? accountLabel(snap, scope, account) : null,
    accountOptions: [...scopeIds].filter((id) => snap.accounts.has(id)).map((id) => ({ id, label: accountLabel(snap, scope, id), accountType: snap.accounts.get(id)!.accountType })),
    accounts: accountsOverview.filter((a) => selectedIds.includes(a.id)),
    cash,
    totals,
    title: labels.title,
    description: labels.description,
    generatedAt: now.toISOString(),
    ledgerError: snap.ledgerError,
    hasTransactions: ledger.length > 0,
    positions,
    metrics,
    allocation,
    history: { points: history.points, firstTransactionDate: history.firstTransactionDate, gapDays: history.gapDays },
    yearly,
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
  type: "BUY" | "SELL" | "SPLIT" | "BANKRUPTCY" | "CONVERT_OUT" | "CONVERT_IN" | "CASH_IN_LIEU" | "CASH_DISTRIBUTION";
  executedAt: string;
  sequence: number;
  quantity: string;
  price: string;
  currency: string;
  feeAmount: string;
  feeCurrency: string;
  fxRate: string;
  fxSource: string;
  settlementNok: string | null;
  brokerReference: string | null;
  notes: string | null;
  updatedAt: string;
}

export function transactionViews(db: Db, snap: LedgerSnapshot, scope: Scope, instrumentId?: string, accountId?: string | null): TransactionView[] {
  const scopeIds = scopeAccountIds(snap, scope);
  const ids = accountId && scopeIds.has(accountId) ? new Set([accountId]) : scopeIds;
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
        settlementNok: t.settlementNok,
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
  return {
    scope,
    instrument: { id: inst.id, ticker: inst.ticker, mic: inst.mic, name: inst.name, currency: inst.currency, sector: inst.sector, country: inst.country, isin: inst.isin },
    position,
    quote: q ? { ...q, status: classifyQuote(q, inst.currency, now) } : null,
    fx: { status: fxStatus, rate: inst.currency === "NOK" ? "1" : (fxRow?.rate ?? null), date: fxRow?.date ?? null },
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

/** Finish time of the most recent successful research import, if any. */
export function lastResearchRunAt(db: Db): string | null {
  return db.select({ finishedAt: researchRuns.finishedAt }).from(researchRuns).orderBy(desc(researchRuns.finishedAt)).limit(1).get()?.finishedAt ?? null;
}
