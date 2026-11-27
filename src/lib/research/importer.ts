/**
 * Research bundle validation and atomic import.
 *
 * Guarantees
 * - Only research tables are written. Bundles containing transaction-like payloads are rejected.
 * - Validation failure leaves the database unchanged (nothing is written before validation passes,
 *   and the write itself is a single SQLite transaction).
 * - Idempotent: re-importing the same runId with the same checksum is a no-op; the same runId with
 *   different content is rejected.
 * - Newer observations are never replaced by older ones.
 */
import { createHash } from "node:crypto";
import { and, eq, gte, lte } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  companyResearch,
  dailyPrices,
  events,
  fxRates,
  instruments,
  news,
  newsInstruments,
  portfolioAnalyses,
  quotes,
  recommendations,
  researchRuns,
  sources,
} from "../db/schema";
import { dec } from "../finance/decimal";
import { zodMessages } from "../validation";
import { bundleSchema, FORBIDDEN_KEYS, type InstrumentRef, type ResearchBundle } from "./schema";
import { currentFingerprints } from "../services/dashboard-data";

export interface ImportReport {
  ok: boolean;
  dryRun: boolean;
  alreadyImported: boolean;
  runId: string | null;
  errors: string[];
  warnings: string[];
  counts: Record<string, { inserted: number; skipped: number }>;
}

const MAX_PRICE = dec("10000000");
const FUTURE_TOLERANCE_MS = 24 * 3600_000;

export function checksumOf(raw: unknown): string {
  return `sha256:${createHash("sha256").update(stableStringify(raw)).digest("hex")}`;
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const TRACKING_PARAMS = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|ref|cmpid|ocid|guccounter)$/i;

/** Canonical URL: lowercase host, https, no fragment, no tracking params, no trailing slash. */
export function canonicalUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  if (u.protocol === "http:") u.protocol = "https:";
  for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.toString();
}

const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "as", "at", "by", "with", "is", "its", "after", "from"]);
function titleTokens(t: string): Set<string> {
  return new Set(t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
}
/** Conservative similarity: same publisher and ≥85% token overlap (Jaccard). */
export function isSimilarStory(a: { title: string; publisher: string }, b: { title: string; publisher: string }): boolean {
  if (a.publisher.trim().toLowerCase() !== b.publisher.trim().toLowerCase()) return false;
  const ta = titleTokens(a.title), tb = titleTokens(b.title);
  if (ta.size < 3 || tb.size < 3) return false;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return inter / (ta.size + tb.size - inter) >= 0.85;
}

function refKey(r: InstrumentRef) {
  return `${r.ticker}@${r.mic}`;
}

function findDuplicateIds(label: string, ids: string[], errors: string[]) {
  const seen = new Set<string>();
  for (const i of ids) {
    if (seen.has(i)) errors.push(`${label}: duplicate id "${i}"`);
    seen.add(i);
  }
}

export function parseBundle(raw: unknown): { bundle?: ResearchBundle; errors: string[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { errors: ["Bundle must be a JSON object."] };
  const forbidden = Object.keys(raw).filter((k) => FORBIDDEN_KEYS.includes(k.toLowerCase()));
  if (forbidden.length) {
    return { errors: [`Research bundles may not contain ledger data (${forbidden.join(", ")}). Transactions are entered in the dashboard only.`] };
  }
  const parsed = bundleSchema.safeParse(raw);
  if (!parsed.success) return { errors: zodMessages(parsed.error) };
  return { bundle: parsed.data, errors: [] };
}

interface Resolved {
  instrumentIds: Map<string, { id: string; currency: string } | null>;
  errors: string[];
  warnings: string[];
}

function semanticValidate(db: Db, b: ResearchBundle, opts: { allowRegister: boolean; now: Date }): Resolved {
  const errors: string[] = [];
  const warnings: string[] = [...b.warnings.map((w) => `Agent warning: ${w}`)];
  const nowMs = opts.now.getTime();
  const notFuture = (label: string, ts: string) => {
    if (Date.parse(ts) > nowMs + FUTURE_TOLERANCE_MS) errors.push(`${label}: timestamp ${ts} is in the future`);
  };
  notFuture("generatedAt", b.generatedAt);

  if (b.registerInstruments.length && !opts.allowRegister) {
    errors.push("registerInstruments requires the --allow-register flag (review the new instruments first).");
  }
  const registered = new Map(b.registerInstruments.map((i) => [`${i.ticker}@${i.mic}`, i]));

  const instrumentIds = new Map<string, { id: string; currency: string } | null>();
  const resolve = (label: string, ref: InstrumentRef) => {
    const key = refKey(ref);
    if (!instrumentIds.has(key)) {
      const row = db.select().from(instruments).where(and(eq(instruments.ticker, ref.ticker), eq(instruments.mic, ref.mic))).get();
      if (row) instrumentIds.set(key, { id: row.id, currency: row.currency });
      else if (opts.allowRegister && registered.has(key)) instrumentIds.set(key, null);
      else {
        instrumentIds.set(key, null);
        if (!registered.has(key) || !opts.allowRegister) errors.push(`${label}: unknown instrument ${ref.ticker} on ${ref.mic}. Add it in the dashboard first or register it explicitly.`);
      }
    }
    const r = instrumentIds.get(key);
    return r ?? (registered.has(key) ? { id: "", currency: registered.get(key)!.currency } : null);
  };

  const sourceIdSet = new Set(b.sources.map((s) => s.id));
  findDuplicateIds("sources", b.sources.map((s) => s.id), errors);
  findDuplicateIds("news", b.news.map((n) => n.id), errors);
  findDuplicateIds("events", b.events.map((e) => e.id), errors);
  findDuplicateIds("companyResearch", b.companyResearch.map((c) => c.id), errors);
  findDuplicateIds("portfolioAnalyses", b.portfolioAnalyses.map((a) => a.id), errors);
  findDuplicateIds("recommendations", b.recommendations.map((r) => r.id), errors);
  const checkSources = (label: string, ids: string[]) => {
    for (const s of ids) if (!sourceIdSet.has(s)) errors.push(`${label}: references unknown source id "${s}"`);
  };
  for (const s of b.sources) notFuture(`source ${s.id}`, s.retrievedAt);

  const quoteKeys = new Set<string>();
  b.quotes.forEach((q, i) => {
    const label = `quotes[${i}] ${refKey(q.instrument)}`;
    const inst = resolve(label, q.instrument);
    if (inst && inst.currency !== q.currency) errors.push(`${label}: currency ${q.currency} does not match instrument currency ${inst.currency}`);
    if (dec(q.price).greaterThan(MAX_PRICE)) errors.push(`${label}: implausible price ${q.price}`);
    if (Date.parse(q.marketTimestamp) > Date.parse(q.retrievedAt) + 60_000) errors.push(`${label}: marketTimestamp is after retrievedAt`);
    notFuture(label, q.marketTimestamp);
    notFuture(label, q.retrievedAt);
    const k = `${refKey(q.instrument)}|${q.marketTimestamp}`;
    if (quoteKeys.has(k)) errors.push(`${label}: duplicate quote for the same market timestamp`);
    quoteKeys.add(k);
  });

  b.historicalPrices.forEach((h, i) => {
    const label = `historicalPrices[${i}] ${refKey(h.instrument)}`;
    const inst = resolve(label, h.instrument);
    if (inst && inst.currency !== h.currency) errors.push(`${label}: currency ${h.currency} does not match instrument currency ${inst.currency}`);
    if (h.adjustment !== "none") warnings.push(`${label}: ${h.adjustment}-adjusted closes are stored but not used by the value chart (raw closes required).`);
    notFuture(label, h.retrievedAt);
    const dates = new Set<string>();
    for (const bar of h.bars) {
      if (dates.has(bar.date)) errors.push(`${label}: duplicate bar date ${bar.date}`);
      dates.add(bar.date);
      if (Date.parse(`${bar.date}T00:00:00Z`) > nowMs + FUTURE_TOLERANCE_MS) errors.push(`${label}: bar date ${bar.date} is in the future`);
      const c = dec(bar.close);
      if (c.greaterThan(MAX_PRICE)) errors.push(`${label}: implausible close ${bar.close} on ${bar.date}`);
      const hi = bar.high ? dec(bar.high) : null, lo = bar.low ? dec(bar.low) : null;
      if (hi && lo && hi.lessThan(lo)) errors.push(`${label}: high < low on ${bar.date}`);
      if ((hi && c.greaterThan(hi)) || (lo && c.lessThan(lo))) errors.push(`${label}: close outside high/low range on ${bar.date}`);
      if (bar.open && ((hi && dec(bar.open).greaterThan(hi)) || (lo && dec(bar.open).lessThan(lo)))) errors.push(`${label}: open outside high/low range on ${bar.date}`);
    }
  });

  const fxKeys = new Set<string>();
  b.fxRates.forEach((f, i) => {
    const label = `fxRates[${i}] ${f.currency} ${f.date}`;
    if (f.currency === "NOK") errors.push(`${label}: NOK is the base currency (rate is always 1)`);
    const r = dec(f.nokPerUnit);
    if (r.lessThan("0.00001") || r.greaterThan("10000")) errors.push(`${label}: implausible NOK rate ${f.nokPerUnit}`);
    if (Date.parse(`${f.date}T00:00:00Z`) > nowMs + FUTURE_TOLERANCE_MS) errors.push(`${label}: date is in the future`);
    notFuture(label, f.retrievedAt);
    const k = `${f.currency}|${f.date}`;
    if (fxKeys.has(k)) errors.push(`${label}: duplicate FX observation`);
    fxKeys.add(k);
  });

  const urls = new Set<string>();
  b.news.forEach((n, i) => {
    const label = `news[${i}] ${n.id}`;
    n.instruments.forEach((r) => resolve(label, r));
    notFuture(label, n.publishedAt);
    notFuture(label, n.retrievedAt);
    const cu = canonicalUrl(n.url);
    if (urls.has(cu)) errors.push(`${label}: duplicate canonical URL ${cu}`);
    urls.add(cu);
  });
  b.events.forEach((e, i) => {
    const label = `events[${i}] ${e.id}`;
    if (e.instrument) resolve(label, e.instrument);
    notFuture(label, e.retrievedAt);
  });
  b.companyResearch.forEach((c, i) => {
    const label = `companyResearch[${i}] ${c.id}`;
    resolve(label, c.instrument);
    notFuture(label, c.asOf);
    checkSources(label, [...c.sourceIds, ...c.evidence.flatMap((e) => e.sourceIds)]);
  });

  const fingerprints = currentFingerprints(db);
  const analysisIds = new Set(b.portfolioAnalyses.map((a) => a.id));
  b.portfolioAnalyses.forEach((a, i) => {
    const label = `portfolioAnalyses[${i}] ${a.id} (${a.scope})`;
    notFuture(label, a.asOf);
    checkSources(label, [...a.sourceIds, ...a.analysis.facts.flatMap((f) => f.sourceIds)]);
    if (fingerprints[a.scope] !== a.transactionFingerprint) {
      warnings.push(`${label}: transaction fingerprint does not match the current ledger; the analysis will be shown as stale.`);
    }
  });
  const scopesSeen = new Set<string>();
  for (const a of b.portfolioAnalyses) {
    if (scopesSeen.has(a.scope)) errors.push(`portfolioAnalyses: more than one analysis for scope ${a.scope}`);
    scopesSeen.add(a.scope);
  }
  b.recommendations.forEach((r, i) => {
    const label = `recommendations[${i}] ${r.id}`;
    if (r.instrument) {
      const inst = resolve(label, r.instrument);
      if (inst && r.referenceCurrency && r.referenceCurrency !== inst.currency) errors.push(`${label}: reference currency does not match instrument currency`);
    }
    if (r.referencePrice && !r.referenceCurrency) errors.push(`${label}: referencePrice requires referenceCurrency`);
    if (r.analysisId && !analysisIds.has(r.analysisId)) errors.push(`${label}: analysisId "${r.analysisId}" is not part of this bundle`);
  });

  return { instrumentIds, errors, warnings };
}

export function importBundle(db: Db, raw: unknown, opts: { dryRun?: boolean; allowRegister?: boolean; now?: Date } = {}): ImportReport {
  const now = opts.now ?? new Date();
  const report: ImportReport = { ok: false, dryRun: !!opts.dryRun, alreadyImported: false, runId: null, errors: [], warnings: [], counts: {} };
  const { bundle, errors } = parseBundle(raw);
  if (!bundle) {
    report.errors = errors;
    return report;
  }
  report.runId = bundle.runId;
  const checksum = checksumOf(raw);
  const existingRun = db.select().from(researchRuns).where(eq(researchRuns.id, bundle.runId)).get();
  if (existingRun) {
    if (existingRun.checksum === checksum) {
      report.ok = true;
      report.alreadyImported = true;
      report.warnings.push(`Run ${bundle.runId} was already imported at ${existingRun.finishedAt}; nothing changed.`);
    } else {
      report.errors.push(`Run ${bundle.runId} was already imported with different content. Use a new runId.`);
    }
    return report;
  }

  const v = semanticValidate(db, bundle, { allowRegister: !!opts.allowRegister, now });
  report.warnings.push(...v.warnings);
  if (v.errors.length) {
    report.errors = v.errors;
    return report;
  }

  const count = (k: string, inserted: boolean) => {
    const c = (report.counts[k] ??= { inserted: 0, skipped: 0 });
    if (inserted) c.inserted++;
    else c.skipped++;
  };

  const run = () =>
    db.transaction((txn) => {
      const d = txn as unknown as Db;
      const nowIso = now.toISOString();
      const ids = new Map<string, { id: string; currency: string }>();
      for (const inst of bundle.registerInstruments) {
        const existing = d.select().from(instruments).where(and(eq(instruments.ticker, inst.ticker), eq(instruments.mic, inst.mic))).get();
        if (existing) {
          ids.set(`${inst.ticker}@${inst.mic}`, { id: existing.id, currency: existing.currency });
          count("registerInstruments", false);
          continue;
        }
        const id = crypto.randomUUID();
        d.insert(instruments).values({ id, ...inst, isActive: true, createdAt: nowIso }).run();
        ids.set(`${inst.ticker}@${inst.mic}`, { id, currency: inst.currency });
        count("registerInstruments", true);
      }
      for (const [k, val] of v.instrumentIds) if (val) ids.set(k, val);
      const iid = (r: InstrumentRef) => {
        const x = ids.get(refKey(r));
        if (!x) throw new Error(`Unresolved instrument ${refKey(r)}`);
        return x.id;
      };

      d.insert(researchRuns)
        .values({
          id: bundle.runId,
          agent: bundle.agent,
          model: bundle.model ?? null,
          startedAt: bundle.generatedAt,
          finishedAt: nowIso,
          scope: bundle.scope ?? "shared",
          status: "imported",
          errors: "[]",
          warnings: JSON.stringify(report.warnings),
          sourceCoverage: JSON.stringify({
            quotes: [...new Set(bundle.quotes.map((q) => refKey(q.instrument)))],
            historicalPrices: [...new Set(bundle.historicalPrices.map((h) => refKey(h.instrument)))],
            fxRates: [...new Set(bundle.fxRates.map((f) => f.currency))],
            news: bundle.news.length,
            events: bundle.events.length,
            companyResearch: bundle.companyResearch.map((c) => refKey(c.instrument)),
            portfolioAnalyses: bundle.portfolioAnalyses.map((a) => a.scope),
          }),
          checksum,
        })
        .run();

      for (const s of bundle.sources) {
        d.insert(sources).values({ runId: bundle.runId, sourceKey: s.id, url: s.url, title: s.title ?? null, publisher: s.publisher ?? null, publishedAt: s.publishedAt ?? null, retrievedAt: s.retrievedAt }).run();
        count("sources", true);
      }

      for (const q of bundle.quotes) {
        const res = d
          .insert(quotes)
          .values({
            instrumentId: iid(q.instrument),
            price: dec(q.price).toFixed(),
            currency: q.currency,
            marketTimestamp: new Date(q.marketTimestamp).toISOString(),
            retrievedAt: new Date(q.retrievedAt).toISOString(),
            provider: q.provider,
            sourceUrl: q.sourceUrl ?? null,
            quoteType: q.quoteType,
            session: q.session,
            delayMinutes: q.delayMinutes,
            runId: bundle.runId,
          })
          .onConflictDoNothing()
          .run();
        count("quotes", res.changes > 0);
      }

      for (const h of bundle.historicalPrices) {
        const instrumentId = iid(h.instrument);
        const retrievedAt = new Date(h.retrievedAt).toISOString();
        for (const bar of h.bars) {
          const existing = d.select().from(dailyPrices).where(and(eq(dailyPrices.instrumentId, instrumentId), eq(dailyPrices.date, bar.date), eq(dailyPrices.adjustment, h.adjustment))).get();
          const values = {
            instrumentId,
            date: bar.date,
            open: bar.open ? dec(bar.open).toFixed() : null,
            high: bar.high ? dec(bar.high).toFixed() : null,
            low: bar.low ? dec(bar.low).toFixed() : null,
            close: dec(bar.close).toFixed(),
            adjustment: h.adjustment,
            volume: bar.volume ? dec(bar.volume).toFixed() : null,
            currency: h.currency,
            provider: h.provider,
            sourceUrl: h.sourceUrl ?? null,
            retrievedAt,
            runId: bundle.runId,
          };
          if (!existing) {
            d.insert(dailyPrices).values(values).run();
            count("historicalPrices", true);
          } else if (existing.retrievedAt < retrievedAt) {
            d.update(dailyPrices).set(values).where(eq(dailyPrices.id, existing.id)).run();
            count("historicalPrices", true);
          } else count("historicalPrices", false);
        }
      }

      for (const f of bundle.fxRates) {
        const retrievedAt = new Date(f.retrievedAt).toISOString();
        const existing = d.select().from(fxRates).where(and(eq(fxRates.currency, f.currency), eq(fxRates.date, f.date))).get();
        const values = { currency: f.currency, date: f.date, rate: dec(f.nokPerUnit).toFixed(), provider: f.provider, sourceUrl: f.sourceUrl ?? null, retrievedAt, runId: bundle.runId };
        if (!existing) {
          d.insert(fxRates).values(values).run();
          count("fxRates", true);
        } else if (existing.retrievedAt < retrievedAt) {
          d.update(fxRates).set(values).where(eq(fxRates.id, existing.id)).run();
          count("fxRates", true);
        } else count("fxRates", false);
      }

      for (const n of bundle.news) {
        const cu = canonicalUrl(n.url);
        const instrumentIdsForNews = n.instruments.map(iid);
        let target = d.select().from(news).where(eq(news.canonicalUrl, cu)).get();
        if (!target) {
          const from = new Date(Date.parse(n.publishedAt) - 3 * 86_400_000).toISOString();
          const to = new Date(Date.parse(n.publishedAt) + 3 * 86_400_000).toISOString();
          const nearby = d.select().from(news).where(and(gte(news.publishedAt, from), lte(news.publishedAt, to))).all();
          const similar = nearby.find((x) => isSimilarStory(x, n));
          if (similar) {
            report.warnings.push(`news ${n.id}: treated as duplicate of existing story "${similar.title}" (${similar.publisher}).`);
            target = similar;
          }
        }
        if (target) {
          count("news", false);
        } else {
          const nid = `news_${createHash("sha256").update(cu).digest("hex").slice(0, 24)}`;
          d.insert(news)
            .values({
              id: nid,
              canonicalUrl: cu,
              title: n.title,
              publisher: n.publisher,
              publishedAt: new Date(n.publishedAt).toISOString(),
              retrievedAt: new Date(n.retrievedAt).toISOString(),
              summary: n.summary,
              relevance: n.relevance,
              classification: n.classification,
              topic: n.topic ?? null,
              runId: bundle.runId,
            })
            .run();
          target = d.select().from(news).where(eq(news.id, nid)).get()!;
          count("news", true);
        }
        for (const instrumentId of instrumentIdsForNews) {
          d.insert(newsInstruments).values({ newsId: target.id, instrumentId }).onConflictDoNothing().run();
        }
      }

      for (const e of bundle.events) {
        d.insert(events)
          .values({
            id: `${bundle.runId}:${e.id}`,
            instrumentId: e.instrument ? iid(e.instrument) : null,
            type: e.type,
            title: e.title,
            eventDate: e.date,
            eventTime: e.time ?? null,
            timezone: e.timezone ?? null,
            status: e.status,
            sourceUrl: e.sourceUrl,
            relevance: e.relevance ?? null,
            retrievedAt: new Date(e.retrievedAt).toISOString(),
            runId: bundle.runId,
          })
          .run();
        count("events", true);
      }

      for (const c of bundle.companyResearch) {
        d.insert(companyResearch)
          .values({
            id: `${bundle.runId}:${c.id}`,
            instrumentId: iid(c.instrument),
            asOf: new Date(c.asOf).toISOString(),
            summary: c.summary,
            evidence: JSON.stringify(c.evidence),
            risks: JSON.stringify(c.risks),
            catalysts: JSON.stringify(c.catalysts),
            agent: bundle.agent,
            model: bundle.model ?? null,
            sources: JSON.stringify(c.sourceIds),
            runId: bundle.runId,
          })
          .run();
        count("companyResearch", true);
      }

      for (const a of bundle.portfolioAnalyses) {
        d.insert(portfolioAnalyses)
          .values({
            id: `${bundle.runId}:${a.id}`,
            scope: a.scope,
            asOf: new Date(a.asOf).toISOString(),
            transactionFingerprint: a.transactionFingerprint,
            marketSnapshot: JSON.stringify(a.marketSnapshot ?? {}),
            horizon: a.horizon,
            analysis: JSON.stringify(a.analysis),
            agent: bundle.agent,
            model: bundle.model ?? null,
            sources: JSON.stringify(a.sourceIds),
            runId: bundle.runId,
          })
          .run();
        count("portfolioAnalyses", true);
      }

      const fpByAnalysis = new Map(bundle.portfolioAnalyses.map((a) => [a.id, a.transactionFingerprint]));
      const fpByScope = new Map(bundle.portfolioAnalyses.map((a) => [a.scope, a.transactionFingerprint]));
      for (const r of bundle.recommendations) {
        d.insert(recommendations)
          .values({
            id: `${bundle.runId}:${r.id}`,
            scope: r.scope,
            instrumentId: r.instrument ? iid(r.instrument) : null,
            action: r.action,
            rationale: r.rationale,
            horizon: r.horizon,
            referencePrice: r.referencePrice ? dec(r.referencePrice).toFixed() : null,
            referenceCurrency: r.referenceCurrency ?? null,
            referenceQuoteAt: r.referenceQuoteAt ? new Date(r.referenceQuoteAt).toISOString() : null,
            invalidationConditions: JSON.stringify(r.invalidationConditions),
            analysisId: r.analysisId ? `${bundle.runId}:${r.analysisId}` : null,
            transactionFingerprint: (r.analysisId ? fpByAnalysis.get(r.analysisId) : fpByScope.get(r.scope)) ?? null,
            agent: bundle.agent,
            createdAt: bundle.generatedAt,
            runId: bundle.runId,
          })
          .run();
        count("recommendations", true);
      }

      if (opts.dryRun) throw new DryRunRollback();
    });

  try {
    run();
    report.ok = true;
  } catch (e) {
    if (e instanceof DryRunRollback) {
      report.ok = true;
    } else {
      report.errors.push(`Import failed and was rolled back: ${(e as Error).message}`);
      report.counts = {};
    }
  }
  return report;
}

class DryRunRollback extends Error {
  constructor() {
    super("dry run");
  }
}
