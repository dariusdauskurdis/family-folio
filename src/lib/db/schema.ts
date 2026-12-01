/**
 * FamilyFolio SQLite schema (Drizzle ORM).
 *
 * Conventions
 * - Money, prices, quantities and FX rates are stored as decimal TEXT and processed with
 *   decimal.js. Binary floating point is never used for ledger arithmetic.
 * - Timestamps are ISO-8601 UTC strings (`2026-11-27T14:03:00.000Z`); trading dates are
 *   `YYYY-MM-DD` strings in the exchange's local calendar.
 * - Research tables are written only by the research importer; the transaction ledger is
 *   written only by the transaction service.
 */
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  baseCurrency: text("base_currency").notNull().default("NOK"),
  /** JSON object with optional investment preferences (horizon, goals, notes). */
  preferences: text("preferences").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(now),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id),
    name: text("name").notNull(),
    broker: text("broker"),
    accountType: text("account_type", { enum: ["ordinary", "ASK", "other", "unknown"] })
      .notNull()
      .default("unknown"),
    currency: text("currency").notNull().default("NOK"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("accounts_profile_name_uq").on(t.profileId, t.name)],
);

export const instruments = sqliteTable(
  "instruments",
  {
    id: text("id").primaryKey(),
    ticker: text("ticker").notNull(),
    /** ISO 10383 market identifier code, e.g. XNAS, XAMS, XOSL. */
    mic: text("mic").notNull(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    sector: text("sector"),
    country: text("country"),
    isin: text("isin"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("instruments_ticker_mic_uq").on(t.ticker, t.mic)],
);

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    instrumentId: text("instrument_id")
      .notNull()
      .references(() => instruments.id),
    /**
     * BUY, SELL or SPLIT. A SPLIT reuses the trade columns: quantity = new shares, price = old shares,
     * fee 0, FX 1. A BANKRUPTCY writes off every share held: quantity = shares, price 0,
     * fee 0, FX 1. CONVERT_OUT / CONVERT_IN move a holding into another company's shares at the
     * carried cost. CASH_IN_LIEU pays out the fractional share a reverse split left: quantity = the fraction,
     * price = cash per share (0 if unknown). CASH_DISTRIBUTION is cash paid per share held (e.g. a special distribution before a
     * merger): quantity = shares held, price = gross cash per share, fee = tax withheld. See src/lib/finance/ledger.ts. Dividends, transfers and cash flows will get their own types.
     */
    type: text("type", { enum: ["BUY", "SELL", "SPLIT", "BANKRUPTCY", "CONVERT_OUT", "CONVERT_IN", "CASH_IN_LIEU", "CASH_DISTRIBUTION"] }).notNull(),
    executedAt: text("executed_at").notNull(),
    /** Global, monotonically increasing insertion order. Tie-breaker for identical execution times. */
    sequence: integer("sequence").notNull(),
    quantity: text("quantity").notNull(),
    price: text("price").notNull(),
    currency: text("currency").notNull(),
    feeAmount: text("fee_amount").notNull().default("0"),
    feeCurrency: text("fee_currency").notNull(),
    /** NOK per one unit of `currency` at execution. */
    fxRate: text("fx_rate").notNull(),
    fxSource: text("fx_source", { enum: ["broker", "estimated", "base"] }).notNull(),
    /**
     * BUY/SELL only: the exact NOK amount the broker settled ("Oppgjørsbeløp" on the contract note),
     * positive. When set, the ledger uses it instead of quantity × price × FX ± fee, so cost and
     * proceeds match the broker to the øre (it includes charges such as the US SEC fee and the
     * broker's rounding). Null when unknown.
     */
    settlementNok: text("settlement_nok"),
    /**
     * Date (YYYY-MM-DD) the trade's cash moves on the account ("Rentedato" / value date on the broker's
     * statement). Null when unknown: the cash ledger then estimates it from the market's settlement cycle.
     */
    settlementDate: text("settlement_date"),
    brokerReference: text("broker_reference"),
    notes: text("notes"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("transactions_sequence_uq").on(t.sequence),
    index("transactions_account_instrument_idx").on(t.accountId, t.instrumentId),
  ],
);

/**
 * Cash movements on an account that are not part of a trade: opening balance, deposits, withdrawals,
 * transfers between own accounts, dividends, interest, fees, tax payments and corrections. Cash from
 * trades (buy, sell, cash distribution, fractional payout) is derived from `transactions` and never
 * stored here, so it cannot be counted twice. See src/lib/finance/cash.ts.
 *
 * - amount: signed NOK decimal string as on the statement (+ in, − out).
 * - bookedDate: the statement's date ("Dato"); valueDate: when the money counts ("Rentedato").
 * - transferId links the two legs of a transfer between own accounts (created and removed together).
 */
export const cashTransactions = sqliteTable(
  "cash_transactions",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    type: text("type", {
      enum: ["OPENING_BALANCE", "DEPOSIT", "WITHDRAWAL", "TRANSFER_IN", "TRANSFER_OUT", "DIVIDEND", "INTEREST", "FEE", "TAX", "ADJUSTMENT", "OTHER"],
    }).notNull(),
    bookedDate: text("booked_date").notNull(),
    valueDate: text("value_date").notNull(),
    amount: text("amount").notNull(),
    currency: text("currency").notNull().default("NOK"),
    transferId: text("transfer_id"),
    reference: text("reference"),
    source: text("source"),
    notes: text("notes"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("cash_transactions_account_idx").on(t.accountId, t.valueDate), index("cash_transactions_transfer_idx").on(t.transferId)],
);

export const transactionAudit = sqliteTable("transaction_audit", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** Not a foreign key: audit rows must survive deletion of the transaction. */
  transactionId: text("transaction_id").notNull(),
  operation: text("operation", { enum: ["CREATE", "UPDATE", "DELETE"] }).notNull(),
  previousValues: text("previous_values"),
  newValues: text("new_values"),
  createdAt: text("created_at").notNull().default(now),
});

export const researchRuns = sqliteTable("research_runs", {
  id: text("id").primaryKey(),
  agent: text("agent").notNull(),
  model: text("model"),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at").notNull(),
  scope: text("scope").notNull(),
  status: text("status", { enum: ["imported"] }).notNull(),
  errors: text("errors").notNull().default("[]"),
  warnings: text("warnings").notNull().default("[]"),
  sourceCoverage: text("source_coverage").notNull().default("{}"),
  checksum: text("checksum").notNull(),
});

export const sources = sqliteTable(
  "sources",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id")
      .notNull()
      .references(() => researchRuns.id),
    sourceKey: text("source_key").notNull(),
    url: text("url").notNull(),
    title: text("title"),
    publisher: text("publisher"),
    publishedAt: text("published_at"),
    retrievedAt: text("retrieved_at").notNull(),
  },
  (t) => [uniqueIndex("sources_run_key_uq").on(t.runId, t.sourceKey)],
);

export const quotes = sqliteTable(
  "quotes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instrumentId: text("instrument_id")
      .notNull()
      .references(() => instruments.id),
    price: text("price").notNull(),
    currency: text("currency").notNull(),
    marketTimestamp: text("market_timestamp").notNull(),
    retrievedAt: text("retrieved_at").notNull(),
    provider: text("provider").notNull(),
    sourceUrl: text("source_url"),
    quoteType: text("quote_type", { enum: ["realtime", "delayed", "close", "unknown"] }).notNull(),
    session: text("session", { enum: ["regular", "pre", "post", "closed", "unknown"] }).notNull(),
    delayMinutes: integer("delay_minutes"),
    runId: text("run_id").references(() => researchRuns.id),
  },
  (t) => [uniqueIndex("quotes_instrument_ts_uq").on(t.instrumentId, t.marketTimestamp)],
);

export const dailyPrices = sqliteTable(
  "daily_prices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instrumentId: text("instrument_id")
      .notNull()
      .references(() => instruments.id),
    date: text("date").notNull(),
    open: text("open"),
    high: text("high"),
    low: text("low"),
    close: text("close").notNull(),
    /** none = raw traded prices (used by charts); split/split_dividend = adjusted series. */
    adjustment: text("adjustment", { enum: ["none", "split", "split_dividend"] }).notNull(),
    volume: text("volume"),
    currency: text("currency").notNull(),
    provider: text("provider").notNull(),
    sourceUrl: text("source_url"),
    retrievedAt: text("retrieved_at").notNull(),
    runId: text("run_id").references(() => researchRuns.id),
  },
  (t) => [uniqueIndex("daily_prices_uq").on(t.instrumentId, t.date, t.adjustment)],
);

export const fxRates = sqliteTable(
  "fx_rates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    currency: text("currency").notNull(),
    date: text("date").notNull(),
    /** NOK per one unit of `currency`. */
    rate: text("rate").notNull(),
    provider: text("provider").notNull(),
    sourceUrl: text("source_url"),
    retrievedAt: text("retrieved_at").notNull(),
    runId: text("run_id").references(() => researchRuns.id),
  },
  (t) => [uniqueIndex("fx_rates_currency_date_uq").on(t.currency, t.date)],
);

export const news = sqliteTable("news", {
  id: text("id").primaryKey(),
  canonicalUrl: text("canonical_url").notNull().unique(),
  title: text("title").notNull(),
  publisher: text("publisher").notNull(),
  publishedAt: text("published_at").notNull(),
  retrievedAt: text("retrieved_at").notNull(),
  summary: text("summary").notNull(),
  relevance: text("relevance").notNull(),
  classification: text("classification", { enum: ["fact", "rumor", "opinion", "analysis"] }).notNull(),
  topic: text("topic"),
  runId: text("run_id").references(() => researchRuns.id),
});

export const newsInstruments = sqliteTable(
  "news_instruments",
  {
    newsId: text("news_id")
      .notNull()
      .references(() => news.id, { onDelete: "cascade" }),
    instrumentId: text("instrument_id")
      .notNull()
      .references(() => instruments.id),
  },
  (t) => [primaryKey({ columns: [t.newsId, t.instrumentId] })],
);

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    /** Null for macro events (central bank meetings, CPI releases, ...). */
    instrumentId: text("instrument_id").references(() => instruments.id),
    type: text("type").notNull(),
    title: text("title").notNull(),
    eventDate: text("event_date").notNull(),
    eventTime: text("event_time"),
    timezone: text("timezone"),
    status: text("status", { enum: ["confirmed", "estimated"] }).notNull(),
    sourceUrl: text("source_url").notNull(),
    relevance: text("relevance"),
    retrievedAt: text("retrieved_at").notNull(),
    runId: text("run_id").references(() => researchRuns.id),
  },
  (t) => [index("events_date_idx").on(t.eventDate)],
);

export const companyResearch = sqliteTable("company_research", {
  id: text("id").primaryKey(),
  instrumentId: text("instrument_id")
    .notNull()
    .references(() => instruments.id),
  asOf: text("as_of").notNull(),
  summary: text("summary").notNull(),
  /** JSON arrays. Evidence items: { statement, sourceIds[] }. */
  evidence: text("evidence").notNull(),
  risks: text("risks").notNull(),
  catalysts: text("catalysts").notNull(),
  agent: text("agent").notNull(),
  model: text("model"),
  sources: text("sources").notNull(),
  runId: text("run_id")
    .notNull()
    .references(() => researchRuns.id),
});

export const portfolioAnalyses = sqliteTable("portfolio_analyses", {
  id: text("id").primaryKey(),
  /** darius | rona | family */
  scope: text("scope").notNull(),
  asOf: text("as_of").notNull(),
  transactionFingerprint: text("transaction_fingerprint").notNull(),
  marketSnapshot: text("market_snapshot").notNull().default("{}"),
  horizon: text("horizon").notNull(),
  /** Structured analysis JSON (see research bundle schema). */
  analysis: text("analysis").notNull(),
  agent: text("agent").notNull(),
  model: text("model"),
  sources: text("sources").notNull(),
  runId: text("run_id")
    .notNull()
    .references(() => researchRuns.id),
});

export const recommendations = sqliteTable("recommendations", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  instrumentId: text("instrument_id").references(() => instruments.id),
  action: text("action").notNull(),
  rationale: text("rationale").notNull(),
  horizon: text("horizon").notNull(),
  referencePrice: text("reference_price"),
  referenceCurrency: text("reference_currency"),
  referenceQuoteAt: text("reference_quote_at"),
  invalidationConditions: text("invalidation_conditions").notNull(),
  analysisId: text("analysis_id").references(() => portfolioAnalyses.id),
  transactionFingerprint: text("transaction_fingerprint"),
  agent: text("agent").notNull(),
  createdAt: text("created_at").notNull(),
  runId: text("run_id")
    .notNull()
    .references(() => researchRuns.id),
});

export const watchlist = sqliteTable("watchlist", {
  id: text("id").primaryKey(),
  instrumentId: text("instrument_id")
    .notNull()
    .references(() => instruments.id),
  profileId: text("profile_id").references(() => profiles.id),
  notes: text("notes"),
  targetPrice: text("target_price"),
  targetCurrency: text("target_currency"),
  addedAt: text("added_at").notNull().default(now),
});
