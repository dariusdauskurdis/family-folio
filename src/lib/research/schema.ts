/**
 * Research bundle schema (version 1).
 *
 * Bundles are produced by Claude Code / Codex (or by hand) and imported with
 * `npm run research:import`. They may only touch research tables; transaction payloads are
 * rejected. See instructions/ and fixtures/research-bundle.sample.json.
 */
import { z } from "zod";
import {
  currencySchema,
  httpsUrlSchema,
  isoDateSchema,
  isoDateTimeSchema,
  micSchema,
  newInstrumentSchema,
  nonNegativeDecimal,
  positiveDecimal,
  scopeSchema,
  tickerSchema,
} from "../validation";

export const SCHEMA_VERSION = 1;

export const ACTIONS = ["BUY", "SELL", "HOLD", "WAIT", "REDUCE", "INCREASE", "REVIEW", "NO_DATA"] as const;
export type Action = (typeof ACTIONS)[number];

const id = z.string().trim().regex(/^[A-Za-z0-9._:-]{1,100}$/, "IDs may contain letters, digits, '.', '_', ':' and '-' (max 100)");
const text = (max: number) => z.string().trim().min(1).max(max);
const list = (max = 30, len = 1000) => z.array(text(len)).max(max).default([]);
const sourceIds = z.array(id).max(50).default([]);

export const instrumentRefSchema = z.object({ ticker: tickerSchema, mic: micSchema }).strict();
export type InstrumentRef = z.infer<typeof instrumentRefSchema>;

export const sourceSchema = z
  .object({
    id,
    url: httpsUrlSchema,
    title: text(300).optional(),
    publisher: text(120).optional(),
    publishedAt: isoDateTimeSchema.optional(),
    retrievedAt: isoDateTimeSchema,
  })
  .strict();

export const quoteSchema = z
  .object({
    instrument: instrumentRefSchema,
    price: positiveDecimal,
    currency: currencySchema,
    marketTimestamp: isoDateTimeSchema,
    retrievedAt: isoDateTimeSchema,
    provider: text(120),
    sourceUrl: httpsUrlSchema.optional(),
    quoteType: z.enum(["realtime", "delayed", "close", "unknown"]),
    session: z.enum(["regular", "pre", "post", "closed", "unknown"]).default("unknown"),
    delayMinutes: z.number().int().min(0).max(10_080).nullable().default(null),
  })
  .strict();

export const barSchema = z
  .object({
    date: isoDateSchema,
    open: positiveDecimal.optional(),
    high: positiveDecimal.optional(),
    low: positiveDecimal.optional(),
    close: positiveDecimal,
    volume: nonNegativeDecimal.optional(),
  })
  .strict();

export const historicalPricesSchema = z
  .object({
    instrument: instrumentRefSchema,
    currency: currencySchema,
    adjustment: z.enum(["none", "split", "split_dividend"]),
    provider: text(120),
    sourceUrl: httpsUrlSchema.optional(),
    retrievedAt: isoDateTimeSchema,
    bars: z.array(barSchema).min(1).max(20_000),
  })
  .strict();

export const fxRateSchema = z
  .object({
    currency: currencySchema,
    date: isoDateSchema,
    nokPerUnit: positiveDecimal,
    provider: text(120),
    sourceUrl: httpsUrlSchema.optional(),
    retrievedAt: isoDateTimeSchema,
  })
  .strict();

export const newsSchema = z
  .object({
    id,
    url: httpsUrlSchema,
    title: text(300),
    publisher: text(120),
    publishedAt: isoDateTimeSchema,
    retrievedAt: isoDateTimeSchema,
    summary: text(1200),
    relevance: text(600),
    classification: z.enum(["fact", "rumor", "opinion", "analysis"]),
    /** Empty for macro / industry stories. */
    instruments: z.array(instrumentRefSchema).max(20).default([]),
    topic: text(80).optional(),
  })
  .strict();

export const eventSchema = z
  .object({
    id,
    instrument: instrumentRefSchema.nullable(),
    type: z.enum(["earnings", "dividend", "agm", "investor_day", "product", "regulatory", "macro", "other"]),
    title: text(200),
    date: isoDateSchema,
    time: z.string().regex(/^\d{2}:\d{2}$/, "Expected HH:MM").optional(),
    timezone: text(60).optional(),
    status: z.enum(["confirmed", "estimated"]),
    sourceUrl: httpsUrlSchema,
    relevance: text(600).optional(),
    retrievedAt: isoDateTimeSchema,
  })
  .strict();

export const evidenceSchema = z.object({ statement: text(1000), sourceIds: z.array(id).min(1).max(20) }).strict();

export const companyResearchSchema = z
  .object({
    id,
    instrument: instrumentRefSchema,
    asOf: isoDateTimeSchema,
    summary: text(3000),
    evidence: z.array(evidenceSchema).max(40).default([]),
    risks: list(),
    catalysts: list(),
    sourceIds,
  })
  .strict();

export const analysisBodySchema = z
  .object({
    action: z.enum(ACTIONS),
    summary: text(2000),
    nextAction: text(1000),
    largestExposureNote: text(1000).optional(),
    facts: z.array(evidenceSchema).max(40).default([]),
    interpretations: list(),
    scenarios: list(),
    counterarguments: list(),
    risks: list(),
    catalysts: list(),
    alternatives: list(),
    assumptions: list(),
    invalidationConditions: list(),
    nextReviewDate: isoDateSchema,
    dataLimitations: list(),
  })
  .strict();
export type AnalysisBody = z.infer<typeof analysisBodySchema>;

export const portfolioAnalysisSchema = z
  .object({
    id,
    scope: scopeSchema,
    asOf: isoDateTimeSchema,
    /** Copied from the exported research context; used to mark analyses stale when the ledger changes. */
    transactionFingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    horizon: text(80),
    analysis: analysisBodySchema,
    marketSnapshot: z.record(z.string(), z.unknown()).optional(),
    sourceIds,
  })
  .strict();

export const recommendationSchema = z
  .object({
    id,
    scope: scopeSchema,
    instrument: instrumentRefSchema.nullable().default(null),
    action: z.enum(ACTIONS),
    rationale: text(2000),
    horizon: text(80),
    referencePrice: positiveDecimal.optional(),
    referenceCurrency: currencySchema.optional(),
    referenceQuoteAt: isoDateTimeSchema.optional(),
    invalidationConditions: list(),
    analysisId: id.optional(),
  })
  .strict();

export const bundleSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION, { message: `Unsupported schemaVersion; this application supports ${SCHEMA_VERSION}` }),
    runId: z.string().regex(/^[A-Za-z0-9._:-]{6,100}$/, "runId must be 6-100 characters of letters, digits, '.', '_', ':' or '-'"),
    agent: text(60),
    model: text(80).nullable().optional(),
    generatedAt: isoDateTimeSchema,
    scope: text(200).optional(),
    registerInstruments: z.array(newInstrumentSchema).max(100).default([]),
    quotes: z.array(quoteSchema).max(2000).default([]),
    historicalPrices: z.array(historicalPricesSchema).max(500).default([]),
    fxRates: z.array(fxRateSchema).max(20_000).default([]),
    news: z.array(newsSchema).max(1000).default([]),
    events: z.array(eventSchema).max(1000).default([]),
    companyResearch: z.array(companyResearchSchema).max(500).default([]),
    portfolioAnalyses: z.array(portfolioAnalysisSchema).max(10).default([]),
    recommendations: z.array(recommendationSchema).max(500).default([]),
    sources: z.array(sourceSchema).max(5000).default([]),
    warnings: z.array(text(1000)).max(200).default([]),
  })
  .strict();

export type ResearchBundle = z.infer<typeof bundleSchema>;

/** Keys that indicate an attempt to mutate the ledger through the research importer. */
export const FORBIDDEN_KEYS = ["transactions", "transaction", "trades", "accounts", "ledger", "orders", "positions", "holdings"];
