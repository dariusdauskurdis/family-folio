import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canonicalUrl, importBundle, isSimilarStory } from "@/lib/research/importer";
import { createTransaction } from "@/lib/services/transactions";
import { buildDashboard, currentFingerprints } from "@/lib/services/dashboard-data";
import { exportResearchContext } from "@/lib/research/context";
import { tempDb, txInput } from "./helpers";
import type { Db } from "@/lib/db/client";

const sample = () => JSON.parse(fs.readFileSync("fixtures/research-bundle.sample.json", "utf8"));
const NOW = new Date("2026-11-27T12:00:00Z");
let ctx: ReturnType<typeof tempDb>;
let db: Db;
const count = (t: string) => (db.$client.prepare(`select count(*) c from ${t}`).get() as { c: number }).c;

beforeEach(() => {
  ctx = tempDb();
  db = ctx.db;
  createTransaction(db, txInput({ newInstrument: { ticker: "EXMS", mic: "XNAS", name: "Example Microsystems", currency: "USD" }, executedAt: "2026-11-20T15:00:00Z" }));
});
afterEach(() => ctx.cleanup());

describe("research import", () => {
  it("imports the sample bundle atomically and idempotently", () => {
    const r = importBundle(db, sample(), { now: NOW });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.counts.quotes).toEqual({ inserted: 1, skipped: 0 });
    expect(r.warnings.some((w) => w.includes("stale"))).toBe(true);
    const again = importBundle(db, sample(), { now: NOW });
    expect(again.ok).toBe(true);
    expect(again.alreadyImported).toBe(true);
    expect(count("quotes")).toBe(1);
    expect(count("research_runs")).toBe(1);
  });

  it("dry run validates without writing", () => {
    const r = importBundle(db, sample(), { now: NOW, dryRun: true });
    expect(r.ok).toBe(true);
    expect(r.counts.news!.inserted).toBe(2);
    expect(count("research_runs")).toBe(0);
    expect(count("news")).toBe(0);
  });

  it("rejects the same runId with different content", () => {
    importBundle(db, sample(), { now: NOW });
    const b = sample();
    b.quotes[0].price = "131";
    expect(importBundle(db, b, { now: NOW }).errors[0]).toMatch(/different content/);
  });

  it("rejects transaction payloads, unsupported versions, unknown instruments, malformed data — leaving the DB unchanged", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mutating arbitrary JSON fixtures
    const cases: [string, (b: any) => void, RegExp][] = [
      ["transactions", (b) => (b.transactions = [{ type: "BUY" }]), /ledger data/],
      ["version", (b) => (b.schemaVersion = 2), /schemaVersion/],
      ["unknown instrument", (b) => (b.quotes[0].instrument = { ticker: "NOPE", mic: "XNAS" }), /unknown instrument/],
      ["url", (b) => (b.news[0].url = "javascript:alert(1)"), /url/i],
      ["currency", (b) => (b.quotes[0].currency = "EUR"), /does not match/],
      ["bad currency code", (b) => (b.fxRates[0].currency = "usd1"), /3-letter/],
      ["bad date", (b) => (b.fxRates[0].date = "2026-02-30"), /calendar date/],
      ["negative price", (b) => (b.quotes[0].price = "-1"), /greater than zero/],
      ["impossible bar", (b) => (b.historicalPrices[0].bars[0].high = "100"), /close outside|high < low/],
      ["future", (b) => (b.quotes[0].marketTimestamp = "2027-06-01T00:00:00Z"), /future|after retrievedAt/],
      ["duplicate id", (b) => b.news.push({ ...b.news[1], url: "https://example.com/other" }), /duplicate id/],
      ["unknown source", (b) => (b.companyResearch[0].sourceIds = ["missing"]), /unknown source/],
      ["unknown key", (b) => (b.surprise = 1), /unrecognized/i],
      ["NOK fx", (b) => (b.fxRates[0].currency = "NOK"), /base currency/],
      ["register without flag", (b) => (b.registerInstruments = [{ ticker: "NEW", mic: "XNAS", name: "New", currency: "USD" }]), /allow-register/],
    ];
    for (const [name, mutate, re] of cases) {
      const b = sample();
      mutate(b);
      const r = importBundle(db, b, { now: NOW });
      expect(r.ok, name).toBe(false);
      expect(r.errors.join("\n"), name).toMatch(re);
    }
    for (const t of ["research_runs", "quotes", "news", "events", "fx_rates", "daily_prices", "company_research", "portfolio_analyses", "recommendations", "sources"]) expect(count(t), t).toBe(0);
    expect(count("transactions")).toBe(1);
  });

  it("never replaces newer observations with older ones and preserves quote history", () => {
    importBundle(db, sample(), { now: NOW });
    const older = sample();
    older.runId = "sample-older-run";
    older.quotes[0].marketTimestamp = "2026-11-25T21:00:00Z";
    older.quotes[0].price = "1.5";
    older.fxRates = [{ ...older.fxRates[0], nokPerUnit: "99", retrievedAt: "2026-11-27T01:00:00Z" }];
    older.news = []; older.events = []; older.companyResearch = []; older.portfolioAnalyses = []; older.recommendations = [];
    older.historicalPrices = [];
    const r = importBundle(db, older, { now: NOW });
    expect(r.errors).toEqual([]);
    expect(r.counts.fxRates).toEqual({ inserted: 0, skipped: 1 });
    expect(count("quotes")).toBe(2);
    const dash = buildDashboard(db, "darius", NOW);
    const pos = dash.positions[0]!;
    expect("price" in pos.quote && pos.quote.price).toBe("130.25");
    expect(pos.fx.rate).toBe("10.95");
  });

  it("deduplicates news by canonical URL and conservative similarity", () => {
    expect(canonicalUrl("http://WWW.Example.com/a/?utm_source=x&b=2#frag")).toBe("https://example.com/a?b=2");
    expect(isSimilarStory({ title: "Example Microsystems reports record order backlog for data-centre chips", publisher: "Example Wire" }, { title: "Example Microsystems reports record order backlog for data centre chips", publisher: "Example Wire" })).toBe(true);
    expect(isSimilarStory({ title: "Example Microsystems reports record order backlog", publisher: "Example Wire" }, { title: "Example Microsystems cuts outlook on weak orders", publisher: "Example Wire" })).toBe(false);
    importBundle(db, sample(), { now: NOW });
    const b = sample();
    b.runId = "sample-dup-news";
    b.quotes = []; b.historicalPrices = []; b.fxRates = []; b.events = []; b.companyResearch = []; b.portfolioAnalyses = []; b.recommendations = [];
    b.news[0].url = "https://www.example.com/news/exms-order-backlog"; // same canonical URL
    b.news[1].url = "https://example.com/news/central-bank-holds-rate-update";
    b.news[1].title = "Example central bank keeps the policy rate unchanged";
    const r = importBundle(db, b, { now: NOW });
    expect(r.errors).toEqual([]);
    expect(count("news")).toBe(2);
  });

  it("marks analyses stale when the ledger changes and fresh when fingerprint matches", () => {
    const b = sample();
    b.portfolioAnalyses[0].transactionFingerprint = currentFingerprints(db).family;
    importBundle(db, b, { now: NOW });
    let dash = buildDashboard(db, "family", NOW);
    expect(dash.briefing.analysis?.stale).toBe(false);
    expect(dash.positions[0]!.recommendation?.action).toBe("HOLD");
    expect(dash.positions[0]!.recommendation?.stale).toBe(false);
    const first = dash.positions[0]!;
    createTransaction(db, txInput({ accountId: first.accounts[0]!.accountId, instrumentId: first.instrument.id, newAccount: undefined, newInstrument: undefined, quantity: "1", executedAt: "2026-11-21T15:00:00Z" }));
    dash = buildDashboard(db, "family", NOW);
    expect(dash.briefing.analysis?.stale).toBe(true);
    expect(dash.briefing.analysis?.staleReasons[0]).toMatch(/Transactions changed/);
    expect(dash.positions[0]!.recommendation?.stale).toBe(true);
    // Personal scopes do not see the family analysis
    expect(buildDashboard(db, "darius", NOW).briefing.analysis).toBeNull();
  });

  it("exports a minimal research context without transaction history or account details", () => {
    importBundle(db, sample(), { now: NOW });
    const c = exportResearchContext(db, { now: NOW });
    const s = JSON.stringify(c);
    expect(c.instruments.map((i) => i.ticker)).toEqual(["EXMS"]);
    expect(c.instruments[0]!.heldBy).toEqual(["darius"]);
    expect(s).not.toMatch(/Main|broker|executedAt|"quantity"|valueNok/);
    expect(c.portfolios.darius.transactionFingerprint).toBe(currentFingerprints(db).darius);
    const withAmounts = exportResearchContext(db, { now: NOW, includeAmounts: true });
    expect(JSON.stringify(withAmounts)).toMatch(/valueNok/);
  });
});
