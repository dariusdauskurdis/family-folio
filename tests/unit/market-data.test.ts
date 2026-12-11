import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db/client";
import { refreshMarketData, looksLikeSplit } from "@/lib/market-data/refresh";
import {
  parseAmount,
  parseNasdaqHistorical,
  parseNasdaqLiveQuote,
  parseNasdaqTimestamp,
  parseNorgesBankCsv,
  pickNordicInstrument,
  sessionFinal,
  VENUES,
  zonedToUtc,
  type Fetch,
} from "@/lib/market-data/sources";
import { createTransaction } from "@/lib/services/transactions";
import { tempDb, txInput } from "./helpers";

const NB_CSV = [
  "FREQ;Frequency;BASE_CUR;Base Currency;QUOTE_CUR;Quote Currency;TENOR;Tenor;DECIMALS;CALCULATED;UNIT_MULT;Unit Multiplier;COLLECTION;Collection Indicator;TIME_PERIOD;OBS_VALUE",
  "B;Business;USD;US dollar;NOK;Norwegian krone;SP;Spot;4;false;0;Units;C;ECB concertation time 14:15 CET;2026-12-09;9.8373",
  "B;Business;USD;US dollar;NOK;Norwegian krone;SP;Spot;4;false;0;Units;C;ECB concertation time 14:15 CET;2026-12-10;9.8093",
  "B;Business;SEK;Swedish krona;NOK;Norwegian krone;SP;Spot;2;false;2;Hundreds;C;ECB concertation time 14:15 CET;2026-12-10;95.23",
].join("\n");

const usRow = (date: string, close: string) => ({ date, close: `$${close}`, volume: "1,000", open: `$${close}`, high: `$${close}`, low: `$${close}` });
const history = (rows: unknown[]) => ({ data: { tradesTable: { rows } } });
const closedInfo = { data: { marketStatus: "Closed", primaryData: { lastSalePrice: "$101", lastTradeTimestamp: "Dec 10, 2026 7:59 PM ET", isRealTime: true } } };

function mockFetch(routes: Record<string, unknown>): { fetch: Fetch; urls: string[] } {
  const urls: string[] = [];
  const fetchFn: Fetch = async (url) => {
    urls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return new Response("not found", { status: 404 });
    const body = routes[key];
    return typeof body === "string" ? new Response(body) : Response.json(body);
  };
  return { fetch: fetchFn, urls };
}

describe("market data parsers", () => {
  it("parses amounts strictly", () => {
    expect(parseAmount("$1,234.50")).toBe("1234.5");
    expect(parseAmount("SEK 5.34")).toBe("5.34");
    expect(parseAmount("N/A")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-1.2")).toBeNull();
  });

  it("converts exchange-local times to UTC across DST", () => {
    expect(zonedToUtc("2026-12-10", 16, 0, "America/New_York")).toBe("2026-12-10T21:00:00.000Z");
    expect(zonedToUtc("2026-07-10", 16, 0, "America/New_York")).toBe("2026-07-10T20:00:00.000Z");
    expect(zonedToUtc("2026-12-10", 17, 30, "Europe/Stockholm")).toBe("2026-12-10T16:30:00.000Z");
    expect(parseNasdaqTimestamp("Dec 11, 2026 10:13 AM ET")).toBe("2026-12-11T15:13:00.000Z");
    expect(parseNasdaqTimestamp("Closed at Dec 10, 2026 4:00 PM ET")).toBe("2026-12-10T21:00:00.000Z");
  });

  it("only treats a day as final after the session close", () => {
    const us = VENUES.XNAS!;
    expect(sessionFinal("2026-12-10", us, new Date("2026-12-10T20:00:00Z"))).toBe(false);
    expect(sessionFinal("2026-12-10", us, new Date("2026-12-10T21:31:00Z"))).toBe(true);
  });

  it("parses Nasdaq history and ignores extended-hours quotes", () => {
    const bars = parseNasdaqHistorical(history([usRow("12/10/2026", "347.87"), usRow("12/09/2026", "349.02"), { date: "12/08/2026", close: "N/A" }]));
    expect(bars.map((b) => [b.date, b.close])).toEqual([["2026-12-09", "349.02"], ["2026-12-10", "347.87"]]);
    expect(parseNasdaqHistorical({ data: null })).toEqual([]);
    expect(parseNasdaqLiveQuote(closedInfo)).toBeNull();
    expect(parseNasdaqLiveQuote({ data: { marketStatus: "Market Open", primaryData: { lastSalePrice: "$340.19", lastTradeTimestamp: "Dec 11, 2026 10:13 AM ET", isRealTime: true } } })).toEqual({
      price: "340.19",
      marketTimestamp: "2026-12-11T15:13:00.000Z",
      realtime: true,
    });
  });

  it("drops OHLC that contradicts the close instead of failing import", () => {
    const [bar] = parseNasdaqHistorical(history([{ date: "12/10/2026", close: "$10", open: "$9", high: "$9.5", low: "$8" }]));
    expect(bar).toEqual({ date: "2026-12-10", close: "10" });
  });

  it("scales Norges Bank rates by the unit multiplier", () => {
    expect(parseNorgesBankCsv(NB_CSV)).toEqual([
      { currency: "USD", date: "2026-12-09", nokPerUnit: "9.8373" },
      { currency: "USD", date: "2026-12-10", nokPerUnit: "9.8093" },
      { currency: "SEK", date: "2026-12-10", nokPerUnit: "0.9523" },
    ]);
  });

  it("picks a unique Nasdaq Nordic order book", () => {
    const search = { data: [{ instruments: [{ orderbookId: "A1", symbol: "DONE", currency: "SEK", isin: "SE1", assetClass: "SHARES" }, { orderbookId: "B2", symbol: "DONE", currency: "EUR", isin: "SE1", assetClass: "SHARES" }] }] };
    expect(pickNordicInstrument(search, "DONE", "SEK", null)?.orderbookId).toBe("A1");
    expect(pickNordicInstrument(search, "DONE", "SEK", "SE9")).toBeNull();
    expect(pickNordicInstrument(search, "NOPE", "SEK", null)).toBeNull();
  });

  it("recognises split-like ratios only", () => {
    expect(looksLikeSplit("100", "50")).toBe(true);
    expect(looksLikeSplit("0.5", "10.1")).toBe(true);
    expect(looksLikeSplit("0.8832", "0.3901")).toBe(false); // a real crash (ratio 2.26)
    expect(looksLikeSplit("100", "130")).toBe(false);
  });
});

describe("refreshMarketData", () => {
  const NOW = new Date("2026-12-11T09:00:00Z");
  let ctx: ReturnType<typeof tempDb>;
  let db: Db;
  const count = (t: string) => (db.$client.prepare(`select count(*) c from ${t}`).get() as { c: number }).c;

  beforeEach(() => {
    ctx = tempDb();
    db = ctx.db;
    createTransaction(db, txInput({ newInstrument: { ticker: "EXMS", mic: "XNAS", name: "Example Microsystems", currency: "USD" }, executedAt: "2026-12-07T15:00:00Z" }));
  });
  afterEach(() => ctx.cleanup());

  it("imports closes, a closing quote and FX, and is a no-op when nothing is new", async () => {
    const { fetch } = mockFetch({
      "/quote/EXMS/historical": history([usRow("12/10/2026", "101"), usRow("12/09/2026", "100"), usRow("12/08/2026", "99")]),
      "/quote/EXMS/info": closedInfo,
      "data.norges-bank.no": NB_CSV,
    });
    const r = await refreshMarketData(db, { fetch, now: NOW });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.checked).toEqual(["EXMS"]);
    expect(r.counts.historicalPrices).toEqual({ inserted: 3, skipped: 0 });
    expect(r.counts.quotes).toEqual({ inserted: 1, skipped: 0 });
    expect(r.counts.fxRates).toEqual({ inserted: 2, skipped: 0 });
    const q = db.$client.prepare("select price, quote_type, market_timestamp, provider from quotes").get();
    expect(q).toEqual({ price: "101", quote_type: "close", market_timestamp: "2026-12-10T21:00:00.000Z", provider: "Nasdaq (historical quotes, official close)" });
    expect(db.$client.prepare("select agent from research_runs").get()).toEqual({ agent: "familyfolio-refresh" });

    const again = await refreshMarketData(db, { fetch, now: new Date(NOW.getTime() + 60_000) });
    expect(again.ok).toBe(true);
    expect(again.runId).toBeNull();
    expect(count("quotes")).toBe(1);
    expect(count("research_runs")).toBe(1);
  });

  it("skips a split-like jump and keeps going for the rest", async () => {
    const { fetch } = mockFetch({
      "/quote/EXMS/historical": history([usRow("12/10/2026", "50"), usRow("12/09/2026", "100")]),
      "/quote/EXMS/info": closedInfo,
      "data.norges-bank.no": NB_CSV,
    });
    const r = await refreshMarketData(db, { fetch, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ ticker: "EXMS", reason: expect.stringContaining("stock split") }]);
    expect(count("daily_prices")).toBe(0);
    expect(count("fx_rates")).toBe(2);
  });

  it("reports source failures without writing anything", async () => {
    const { fetch } = mockFetch({});
    const r = await refreshMarketData(db, { fetch, now: NOW });
    expect(r.ok).toBe(false);
    expect(r.skipped[0]?.reason).toMatch(/could not fetch/);
    expect(r.warnings.some((w) => w.startsWith("FX:"))).toBe(true);
    expect(count("research_runs")).toBe(0);
  });

  it("treats Norges Bank's 'no data yet' 404 as no new rates, not a failure", async () => {
    const fetchFn: Fetch = async (url) =>
      url.includes("norges-bank")
        ? new Response("<message:Error>No data for data query against the dataflow</message:Error>", { status: 404 })
        : Response.json(url.includes("historical") ? history([usRow("12/10/2026", "101")]) : closedInfo);
    const r = await refreshMarketData(db, { fetch: fetchFn, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("FX:"))).toBe(false);
  });

  it("never asks a source about anything but public identifiers", async () => {
    const { fetch, urls } = mockFetch({ "/quote/EXMS/historical": history([usRow("12/10/2026", "101")]), "data.norges-bank.no": NB_CSV });
    await refreshMarketData(db, { fetch, now: NOW, dryRun: true });
    for (const u of urls) expect(u).not.toMatch(/darius|rona|Main|quantity|1000/i);
    expect(count("quotes")).toBe(0);
  });
});
