/**
 * Seeds an ISOLATED demo database with FICTIONAL data (fixtures/demo.ts).
 * Refuses to touch the production database file.
 *
 *   npm run demo:seed                     # → data/demo.sqlite
 *   npm run demo:seed -- --db <file> --reset
 */
import fs from "node:fs";
import path from "node:path";
import { openDatabase, resolveDbPath } from "../src/lib/db/client";
import { importBundle } from "../src/lib/research/importer";
import { currentFingerprints } from "../src/lib/services/dashboard-data";
import { createTransaction } from "../src/lib/services/transactions";
import { createCashTransaction, createTransfer } from "../src/lib/services/cash";
import { accounts, instruments } from "../src/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { DEMO_DAYS, DEMO_INSTRUMENTS, DEMO_TRANSACTIONS, type DemoTicker, demoFx, demoPrice, PRICED } from "../fixtures/demo";
import { parseArgs } from "./_args";

const { flags, values } = parseArgs();
const target = path.resolve(values.db ?? path.join("data", "demo.sqlite"));
const production = path.resolve(path.join("data", "familyfolio.sqlite"));
if (target === production || (process.env.FAMILYFOLIO_DB_PATH && !values.db && target === resolveDbPath())) {
  console.error(`Refusing to seed demo data into ${target}. Demo data must stay in a separate file.`);
  process.exit(1);
}
if (path.basename(target) === "familyfolio.sqlite") {
  console.error("Refusing: demo database must not be named familyfolio.sqlite.");
  process.exit(1);
}
if (fs.existsSync(target)) {
  if (!flags.has("reset")) {
    console.error(`${target} exists. Use --reset to recreate it.`);
    process.exit(1);
  }
  for (const s of ["", "-wal", "-shm"]) fs.rmSync(target + s, { force: true });
}

const db = openDatabase(target);
const now = new Date();
const DAY = 86_400_000;
const startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - DEMO_DAYS * DAY;
const dateOf = (i: number) => new Date(startMs + i * DAY).toISOString().slice(0, 10);
const isWeekday = (i: number) => {
  const d = new Date(startMs + i * DAY).getUTCDay();
  return d !== 0 && d !== 6;
};
// Last completed trading day (close at 21:00 UTC)
let lastIdx = DEMO_DAYS;
while (!isWeekday(lastIdx) || Date.parse(`${dateOf(lastIdx)}T21:00:00Z`) > now.getTime()) lastIdx--;

for (const t of DEMO_TRANSACTIONS) {
  const inst = DEMO_INSTRUMENTS[t.ticker];
  const idx = DEMO_DAYS - t.daysAgo;
  const existingAcc = db.select().from(accounts).where(and(eq(accounts.profileId, t.owner), eq(accounts.name, t.account))).get();
  const existingInst = db.select().from(instruments).where(and(eq(instruments.ticker, inst.ticker), eq(instruments.mic, inst.mic))).get();
  createTransaction(db, {
    profileId: t.owner,
    ...(existingAcc ? { accountId: existingAcc.id } : { newAccount: { name: t.account, broker: "Demo Broker", accountType: t.accountType } }),
    ...(existingInst ? { instrumentId: existingInst.id } : { newInstrument: inst }),
    type: t.type,
    executedAt: `${dateOf(idx)}T14:00:00.000Z`,
    quantity: t.quantity,
    price: demoPrice(t.ticker, idx).toFixed(2),
    currency: inst.currency,
    feeAmount: t.fee,
    feeCurrency: inst.currency,
    fxRate: inst.currency === "NOK" ? "1" : demoFx(inst.currency, idx).toFixed(4),
    fxSource: inst.currency === "NOK" ? "base" : "broker",
    brokerReference: `DEMO-${t.owner}-${t.ticker}-${idx}`,
    notes: "Fictional demo transaction",
  });
}

// Fictional cash for Darius: opening balances before the first trade, a deposit and a transfer between his
// accounts. Rona's account deliberately has no opening balance, so the UI shows her cash as unknown.
{
  const acc = (name: string) => db.select().from(accounts).where(and(eq(accounts.profileId, "darius"), eq(accounts.name, name))).get()!.id;
  const ordinary = acc("Demo ordinary"), ask = acc("Demo ASK");
  const before = dateOf(-1);
  createCashTransaction(db, { profileId: "darius", accountId: ordinary, type: "OPENING_BALANCE", bookedDate: before, amount: "250000", notes: "Fictional demo opening balance" });
  createCashTransaction(db, { profileId: "darius", accountId: ask, type: "OPENING_BALANCE", bookedDate: before, amount: "300000", notes: "Fictional demo opening balance" });
  createCashTransaction(db, { profileId: "darius", accountId: ordinary, type: "DEPOSIT", bookedDate: dateOf(DEMO_DAYS - 40), amount: "10000", notes: "Fictional demo deposit" });
  createTransfer(db, { profileId: "darius", fromAccountId: ordinary, toAccountId: ask, bookedDate: dateOf(DEMO_DAYS - 20), amount: "5000", notes: "Fictional demo transfer" });
}

const fp = currentFingerprints(db);
const retrievedAt = now.toISOString();
const ref = (t: DemoTicker) => ({ ticker: DEMO_INSTRUMENTS[t].ticker, mic: DEMO_INSTRUMENTS[t].mic });
const src = "https://example.com/demo";
const weekdays = Array.from({ length: lastIdx + 1 }, (_, i) => i).filter(isWeekday);
const lastDate = dateOf(lastIdx);
const future = (days: number) => dateOf(DEMO_DAYS + days);

const analysis = (summary: string, nextAction: string, action: string, extra: Partial<Record<string, string[]>> = {}) => ({
  action,
  summary,
  nextAction,
  facts: [{ statement: "Fictional: Example Microsystems reported an 18% rise in order backlog.", sourceIds: ["s1"] }],
  interpretations: ["Fictional interpretation for demonstration."],
  scenarios: [],
  counterarguments: ["Good news may already be reflected in the price."],
  risks: ["Concentration in semiconductors", "Currency exposure (USD/EUR vs NOK)"],
  catalysts: ["Upcoming quarterly results"],
  alternatives: ["Diversify new contributions across sectors"],
  assumptions: ["No information about available cash or risk tolerance."],
  invalidationConditions: ["Order backlog declines"],
  nextReviewDate: future(60),
  dataLimitations: ["All demo data is fictional."],
  ...extra,
});

const bundle = {
  schemaVersion: 1,
  runId: `demo-${lastDate}`,
  agent: "demo-fixture",
  model: null,
  generatedAt: retrievedAt,
  scope: "FICTIONAL demo data",
  quotes: PRICED.map((t) => ({
    instrument: ref(t),
    price: demoPrice(t, lastIdx).toFixed(2),
    currency: DEMO_INSTRUMENTS[t].currency,
    marketTimestamp: `${lastDate}T21:00:00Z`,
    retrievedAt,
    provider: "Demo data (fictional)",
    sourceUrl: `${src}/quotes/${t}`,
    quoteType: "close",
    session: "closed",
    delayMinutes: null,
  })),
  historicalPrices: PRICED.map((t) => ({
    instrument: ref(t),
    currency: DEMO_INSTRUMENTS[t].currency,
    adjustment: "none",
    provider: "Demo data (fictional)",
    sourceUrl: `${src}/history/${t}`,
    retrievedAt,
    bars: weekdays.map((i) => ({ date: dateOf(i), close: demoPrice(t, i).toFixed(2) })),
  })),
  fxRates: ["USD", "EUR", "SEK"].flatMap((c) => weekdays.map((i) => ({ currency: c, date: dateOf(i), nokPerUnit: demoFx(c, i).toFixed(4), provider: "Demo central bank (fictional)", sourceUrl: `${src}/fx`, retrievedAt }))),
  news: [
    { id: "n1", url: `${src}/news/exms-backlog`, title: "Example Microsystems reports record order backlog (fictional)", publisher: "Demo Wire", publishedAt: `${dateOf(lastIdx - 1)}T13:00:00Z`, retrievedAt, summary: "Fictional: backlog rose 18% quarter on quarter, driven by data-centre demand.", relevance: "Largest shared holding for Darius and Rona.", classification: "fact", instruments: [ref("EXMS")] },
    { id: "n2", url: `${src}/news/pldr-rumor`, title: "Polder Photonics said to explore acquisition (fictional)", publisher: "Demo Markets", publishedAt: `${dateOf(lastIdx - 3)}T09:00:00Z`, retrievedAt, summary: "Fictional unconfirmed report citing unnamed sources.", relevance: "Rumor only — not confirmed by the company.", classification: "rumor", instruments: [ref("PLDR")] },
    { id: "n3", url: `${src}/news/fjrd-capacity`, title: "Fjordvind Energy adds new wind capacity (fictional)", publisher: "Demo Energy News", publishedAt: `${dateOf(lastIdx - 6)}T08:00:00Z`, retrievedAt, summary: "Fictional: new capacity expected online next year.", relevance: "Production growth for a Darius holding.", classification: "fact", instruments: [ref("FJRD")] },
    { id: "n4", url: `${src}/news/rates`, title: "Demo central bank holds policy rate (fictional)", publisher: "Demo Wire", publishedAt: `${dateOf(lastIdx - 2)}T10:00:00Z`, retrievedAt, summary: "Fictional macro story.", relevance: "Affects NOK exchange rates for foreign holdings.", classification: "fact", instruments: [], topic: "Macro" },
  ],
  events: [
    { id: "e1", instrument: ref("EXMS"), type: "earnings", title: "Quarterly results (fictional)", date: future(20), time: "22:05", timezone: "Europe/Oslo", status: "confirmed", sourceUrl: `${src}/ir/exms`, relevance: "Guidance on data-centre demand.", retrievedAt },
    { id: "e2", instrument: ref("PLDR"), type: "earnings", title: "Quarterly results (fictional)", date: future(45), status: "estimated", sourceUrl: `${src}/ir/pldr`, relevance: "Order intake update.", retrievedAt },
    { id: "e3", instrument: ref("FJRD"), type: "dividend", title: "Ex-dividend date (fictional)", date: future(10), status: "estimated", sourceUrl: `${src}/ir/fjrd`, retrievedAt },
    { id: "e4", instrument: ref("EXMS"), type: "agm", title: "Annual general meeting (fictional)", date: dateOf(DEMO_DAYS - 30), status: "confirmed", sourceUrl: `${src}/ir/exms/agm`, retrievedAt },
  ],
  companyResearch: [
    { id: "r-exms", instrument: ref("EXMS"), asOf: retrievedAt, summary: "Fictional research: demand visibility improved; valuation reflects strong growth.", evidence: [{ statement: "Order backlog up 18% (fictional).", sourceIds: ["s1"] }], risks: ["Customer concentration"], catalysts: ["Quarterly results"], sourceIds: ["s1"] },
  ],
  portfolioAnalyses: [
    { id: "a-darius", scope: "darius", asOf: retrievedAt, transactionFingerprint: fp.darius, horizon: "12 months", analysis: analysis("Fictional: Darius’s portfolio is split between a USD chip maker and a NOK utility.", "Review whether the EXMS weight fits Darius’s goals before adding.", "HOLD"), sourceIds: ["s1"] },
    { id: "a-rona", scope: "rona", asOf: retrievedAt, transactionFingerprint: fp.rona, horizon: "12 months", analysis: analysis("Fictional: Rona’s holdings are concentrated in semiconductors; GLCR is unpriced.", "Import a GLCR price before drawing conclusions about allocation.", "REVIEW", { dataLimitations: ["All demo data is fictional.", "GLCR has no imported price."] }), sourceIds: ["s1"] },
    { id: "a-family", scope: "family", asOf: retrievedAt, transactionFingerprint: fp.family, horizon: "12 months", analysis: analysis("Fictional: combined family exposure is concentrated in EXMS, held by both.", "Review combined technology exposure across both portfolios.", "REVIEW", { alternatives: ["Direct new family savings to under-represented sectors"], dataLimitations: ["All demo data is fictional.", "GLCR has no imported price."] }), sourceIds: ["s1"] },
  ],
  recommendations: [
    { id: "d-exms", scope: "darius", instrument: ref("EXMS"), action: "HOLD", rationale: "Fictional: thesis intact.", horizon: "12 months", referencePrice: demoPrice("EXMS", lastIdx).toFixed(2), referenceCurrency: "USD", invalidationConditions: ["Backlog declines"], analysisId: "a-darius" },
    { id: "d-fjrd", scope: "darius", instrument: ref("FJRD"), action: "WAIT", rationale: "Fictional: await capacity update.", horizon: "6 months", invalidationConditions: [], analysisId: "a-darius" },
    { id: "r-exms", scope: "rona", instrument: ref("EXMS"), action: "HOLD", rationale: "Fictional.", horizon: "12 months", invalidationConditions: [], analysisId: "a-rona" },
    { id: "r-pldr", scope: "rona", instrument: ref("PLDR"), action: "REVIEW", rationale: "Fictional: rumor unconfirmed.", horizon: "6 months", invalidationConditions: [], analysisId: "a-rona" },
    { id: "f-exms", scope: "family", instrument: ref("EXMS"), action: "REDUCE", rationale: "Fictional: combined concentration.", horizon: "12 months", invalidationConditions: [], analysisId: "a-family" },
  ],
  sources: [{ id: "s1", url: `${src}/ir/exms/letter`, title: "Shareholder letter (fictional)", publisher: "Example Microsystems", retrievedAt }],
  warnings: ["All demo data is fictional."],
};

const report = importBundle(db, bundle, { now });
if (!report.ok) {
  console.error(report.errors.join("\n"));
  process.exit(1);
}
db.$client.close();
console.log(`Fictional demo database written to ${target}`);
console.log(`Start it with: FAMILYFOLIO_DB_PATH=${path.relative(process.cwd(), target)} npm run dev`);
