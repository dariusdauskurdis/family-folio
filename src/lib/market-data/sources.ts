/**
 * Public market-data sources used by the one-click price refresh (no AI involved).
 *
 * - US listings (Nasdaq, NYSE, NYSE American, Arca, Cboe): Nasdaq quote and historical endpoints.
 * - Nasdaq Nordic (Stockholm, Helsinki, Copenhagen, incl. First North): Nasdaq Nordic endpoints.
 * - FX: Norges Bank's open SDMX API (official NOK reference rates).
 *
 * Every function takes a `fetch` so tests can run without the network. Parsers are pure and
 * return decimal strings; nothing here touches the database.
 */
import { dec } from "../finance/decimal";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface Venue {
  kind: "us" | "nordic";
  timeZone: string;
  /** Regular session close, local time. A day's bar counts as final 30 minutes after it. */
  close: [hour: number, minute: number];
}

const US: Venue = { kind: "us", timeZone: "America/New_York", close: [16, 0] };
export const VENUES: Record<string, Venue> = {
  XNAS: US,
  XNGS: US,
  XNMS: US,
  XNCM: US,
  XNYS: US,
  XASE: US,
  ARCX: US,
  BATS: US,
  XSTO: { kind: "nordic", timeZone: "Europe/Stockholm", close: [17, 30] },
  SSME: { kind: "nordic", timeZone: "Europe/Stockholm", close: [17, 30] },
  XHEL: { kind: "nordic", timeZone: "Europe/Helsinki", close: [18, 30] },
  FNFI: { kind: "nordic", timeZone: "Europe/Helsinki", close: [18, 30] },
  XCSE: { kind: "nordic", timeZone: "Europe/Copenhagen", close: [17, 0] },
  FNDK: { kind: "nordic", timeZone: "Europe/Copenhagen", close: [17, 0] },
};

export interface Bar {
  date: string;
  open?: string;
  high?: string;
  low?: string;
  close: string;
  volume?: string;
}

export interface FetchedQuote {
  price: string;
  marketTimestamp: string;
  quoteType: "realtime" | "delayed" | "close";
  session: "regular" | "closed";
  provider: string;
  sourceUrl: string;
}

export interface FetchedSeries {
  bars: Bar[];
  quote: FetchedQuote | null;
  provider: string;
  sourceUrl: string;
}

const HEADERS = {
  // Nasdaq's API rejects requests without a browser-like User-Agent.
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
};
const TIMEOUT_MS = 20_000;

async function getJson(fetchFn: Fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

// ---------------------------------------------------------------------------------------------
// Time helpers

/** Local calendar date (YYYY-MM-DD) of `at` in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function tzOffsetMs(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in `timeZone` to a UTC ISO string. */
export function zonedToUtc(date: string, hour: number, minute: number, timeZone: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  let ts = guess - tzOffsetMs(new Date(guess), timeZone);
  ts = guess - tzOffsetMs(new Date(ts), timeZone); // second pass settles DST transitions
  return new Date(ts).toISOString();
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** True when the session of local date `date` has closed (plus a 30-minute settling margin). */
export function sessionFinal(date: string, venue: Venue, now: Date): boolean {
  const closeUtc = Date.parse(zonedToUtc(date, venue.close[0], venue.close[1], venue.timeZone));
  return now.getTime() >= closeUtc + 30 * 60_000;
}

// ---------------------------------------------------------------------------------------------
// Number parsing

/** "$1,234.50", "SEK 5.34", "1,234" → "1234.50"; returns null for "N/A", "", negatives, junk. */
export function parseAmount(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).replace(/^[A-Z]{3}\s+/, "").replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return dec(s).greaterThan(0) ? dec(s).toFixed() : null;
}

function parseVolume(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const s = String(raw).replace(/[,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(s) ? dec(s).toFixed() : undefined;
}

/** Drops OHLC fields that are inconsistent with the close (the importer would reject the bar). */
function cleanBar(b: Bar): Bar {
  const c = dec(b.close);
  const hi = b.high ? dec(b.high) : null;
  const lo = b.low ? dec(b.low) : null;
  if ((hi && lo && hi.lessThan(lo)) || (hi && c.greaterThan(hi)) || (lo && c.lessThan(lo)) || (b.open && ((hi && dec(b.open).greaterThan(hi)) || (lo && dec(b.open).lessThan(lo))))) {
    return { date: b.date, close: b.close, ...(b.volume ? { volume: b.volume } : {}) };
  }
  return b;
}

// ---------------------------------------------------------------------------------------------
// Nasdaq (US listings)

const NASDAQ_MONTHS: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

/** "Dec 11, 2026 10:13 AM ET" → UTC ISO. */
export function parseNasdaqTimestamp(raw: string): string | null {
  const m = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM) ET/.exec(raw);
  if (!m) return null;
  const month = NASDAQ_MONTHS[m[1]!];
  if (!month) return null;
  let hour = Number(m[4]) % 12;
  if (m[6] === "PM") hour += 12;
  const date = `${m[3]}-${String(month).padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
  return zonedToUtc(date, hour, Number(m[5]), US.timeZone);
}

/** Rows of the Nasdaq historical endpoint → bars (dates are MM/DD/YYYY, US Eastern). */
export function parseNasdaqHistorical(json: unknown): Bar[] {
  const rows = (json as { data?: { tradesTable?: { rows?: unknown[] | null } | null } | null })?.data?.tradesTable?.rows ?? [];
  const bars: Bar[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(r.date ?? ""));
    const close = parseAmount(r.close);
    if (!dm || !close) continue;
    const bar: Bar = { date: `${dm[3]}-${dm[1]}-${dm[2]}`, close };
    const open = parseAmount(r.open), high = parseAmount(r.high), low = parseAmount(r.low), volume = parseVolume(r.volume);
    if (open) bar.open = open;
    if (high) bar.high = high;
    if (low) bar.low = low;
    if (volume) bar.volume = volume;
    bars.push(cleanBar(bar));
  }
  return bars.sort((a, b) => a.date.localeCompare(b.date));
}

/** Live price during the regular session only; pre/after-hours prices are ignored. */
export function parseNasdaqLiveQuote(json: unknown): { price: string; marketTimestamp: string; realtime: boolean } | null {
  const data = (json as { data?: Record<string, unknown> | null })?.data;
  if (!data || data.marketStatus !== "Market Open") return null;
  const p = data.primaryData as Record<string, unknown> | undefined;
  const price = parseAmount(p?.lastSalePrice);
  const ts = typeof p?.lastTradeTimestamp === "string" ? parseNasdaqTimestamp(p.lastTradeTimestamp) : null;
  if (!price || !ts) return null;
  return { price, marketTimestamp: ts, realtime: p?.isRealTime === true };
}

async function nasdaqUs(fetchFn: Fetch, ticker: string, from: string, to: string, now: Date): Promise<FetchedSeries> {
  const sym = encodeURIComponent(ticker);
  let assetClass = "stocks";
  let histUrl = `https://api.nasdaq.com/api/quote/${sym}/historical?assetclass=${assetClass}&fromdate=${from}&todate=${to}&limit=9999`;
  let bars = parseNasdaqHistorical(await getJson(fetchFn, histUrl));
  if (!bars.length) {
    // ETFs live under a different asset class.
    const etfUrl = `https://api.nasdaq.com/api/quote/${sym}/historical?assetclass=etf&fromdate=${from}&todate=${to}&limit=9999`;
    const etfBars = parseNasdaqHistorical(await getJson(fetchFn, etfUrl).catch(() => null));
    if (etfBars.length) [assetClass, histUrl, bars] = ["etf", etfUrl, etfBars];
  }
  bars = bars.filter((b) => sessionFinal(b.date, US, now));

  const infoUrl = `https://api.nasdaq.com/api/quote/${sym}/info?assetclass=${assetClass}`;
  let quote: FetchedQuote | null = null;
  const live = parseNasdaqLiveQuote(await getJson(fetchFn, infoUrl).catch(() => null));
  if (live) {
    quote = {
      price: live.price,
      marketTimestamp: live.marketTimestamp,
      quoteType: live.realtime ? "realtime" : "delayed",
      session: "regular",
      provider: "Nasdaq (quote info, regular session)",
      sourceUrl: infoUrl,
    };
  } else {
    const last = bars.at(-1);
    if (last) {
      quote = {
        price: last.close,
        marketTimestamp: zonedToUtc(last.date, US.close[0], US.close[1], US.timeZone),
        quoteType: "close",
        session: "closed",
        provider: "Nasdaq (historical quotes, official close)",
        sourceUrl: histUrl,
      };
    }
  }
  return { bars, quote, provider: "Nasdaq (historical quotes)", sourceUrl: histUrl };
}

// ---------------------------------------------------------------------------------------------
// Nasdaq Nordic

interface NordicInstrument {
  orderbookId: string;
  symbol: string;
  isin?: string;
  currency?: string;
  assetClass?: string;
}

/** Picks the order book for ticker + currency (+ ISIN when known). Null if none or ambiguous. */
export function pickNordicInstrument(json: unknown, ticker: string, currency: string, isin: string | null): NordicInstrument | null {
  const groups = ((json as { data?: unknown[] | null })?.data ?? []) as { instruments?: NordicInstrument[] }[];
  const all = groups.flatMap((g) => g.instruments ?? []).filter((i) => i.assetClass === undefined || i.assetClass === "SHARES" || i.assetClass === "ETF");
  let hits = all.filter((i) => i.symbol?.toUpperCase() === ticker.toUpperCase() && i.currency === currency);
  if (isin) hits = hits.filter((i) => i.isin === isin);
  const unique = [...new Map(hits.map((h) => [h.orderbookId, h])).values()];
  return unique.length === 1 ? unique[0]! : null;
}

export function parseNordicChart(json: unknown): Bar[] {
  const rows = (json as { data?: { charts?: { rows?: unknown[] | null } | null } | null })?.data?.charts?.rows ?? [];
  const bars: Bar[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const date = String(r.dateTime ?? "");
    const close = parseAmount(r.close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !close) continue;
    const bar: Bar = { date, close };
    const open = parseAmount(r.open), high = parseAmount(r.high), low = parseAmount(r.low), volume = parseVolume(r.totalVolume);
    if (open) bar.open = open;
    if (high) bar.high = high;
    if (low) bar.low = low;
    if (volume) bar.volume = volume;
    bars.push(cleanBar(bar));
  }
  return bars.sort((a, b) => a.date.localeCompare(b.date));
}

async function nasdaqNordic(fetchFn: Fetch, ticker: string, currency: string, isin: string | null, venue: Venue, from: string, to: string, now: Date): Promise<FetchedSeries> {
  const search = await getJson(fetchFn, `https://api.nasdaq.com/api/nordic/search?searchText=${encodeURIComponent(ticker)}`);
  const inst = pickNordicInstrument(search, ticker, currency, isin);
  if (!inst) throw new Error(`no unique Nasdaq Nordic listing for ${ticker} in ${currency}`);
  const url = `https://api.nasdaq.com/api/nordic/instruments/${encodeURIComponent(inst.orderbookId)}/chart/download?assetClass=${encodeURIComponent(inst.assetClass ?? "SHARES")}&fromDate=${from}&toDate=${to}`;
  const bars = parseNordicChart(await getJson(fetchFn, url)).filter((b) => sessionFinal(b.date, venue, now));
  const last = bars.at(-1);
  const quote: FetchedQuote | null = last
    ? {
        price: last.close,
        marketTimestamp: zonedToUtc(last.date, venue.close[0], venue.close[1], venue.timeZone),
        quoteType: "close",
        session: "closed",
        provider: "Nasdaq Nordic (daily closing price)",
        sourceUrl: url,
      }
    : null;
  return { bars, quote, provider: "Nasdaq Nordic (daily closing price)", sourceUrl: url };
}

export async function fetchSeries(
  fetchFn: Fetch,
  inst: { ticker: string; mic: string; currency: string; isin: string | null },
  from: string,
  now: Date,
): Promise<FetchedSeries> {
  const venue = VENUES[inst.mic];
  if (!venue) throw new Error(`no automatic price source for market ${inst.mic}`);
  const to = localDate(now, venue.timeZone);
  return venue.kind === "us" ? nasdaqUs(fetchFn, inst.ticker, from, to, now) : nasdaqNordic(fetchFn, inst.ticker, inst.currency, inst.isin, venue, from, to, now);
}

// ---------------------------------------------------------------------------------------------
// Norges Bank FX

export interface FetchedFx {
  currency: string;
  date: string;
  nokPerUnit: string;
}

/** Norges Bank CSV (semicolon-separated). OBS_VALUE is per 10^UNIT_MULT units (SEK is per 100). */
export function parseNorgesBankCsv(csv: string): FetchedFx[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = (lines.shift() ?? "").split(";");
  const col = (name: string) => header.indexOf(name);
  const [iCur, iQuote, iMult, iDate, iVal] = [col("BASE_CUR"), col("QUOTE_CUR"), col("UNIT_MULT"), col("TIME_PERIOD"), col("OBS_VALUE")];
  if ([iCur, iQuote, iMult, iDate, iVal].some((i) => i < 0)) throw new Error("unexpected Norges Bank CSV format");
  const out: FetchedFx[] = [];
  for (const line of lines) {
    const f = line.split(";");
    const value = parseAmount(f[iVal]);
    const mult = Number(f[iMult]);
    if (f[iQuote] !== "NOK" || !value || !Number.isInteger(mult) || !/^\d{4}-\d{2}-\d{2}$/.test(f[iDate] ?? "")) continue;
    out.push({ currency: f[iCur]!, date: f[iDate]!, nokPerUnit: dec(value).dividedBy(dec(10).pow(mult)).toFixed() });
  }
  return out;
}

export function norgesBankUrl(currencies: string[], from: string, to: string): string {
  return `https://data.norges-bank.no/api/data/EXR/B.${currencies.join("+")}.NOK.SP?format=csv&startPeriod=${from}&endPeriod=${to}&locale=en`;
}

export async function fetchFx(fetchFn: Fetch, currencies: string[], from: string, to: string): Promise<{ rates: FetchedFx[]; url: string }> {
  const url = norgesBankUrl(currencies, from, to);
  const res = await fetchFn(url, { headers: { ...HEADERS, Accept: "text/csv, */*" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  // Norges Bank answers 404 "No data for data query" when nothing has been published in the period yet.
  if (res.status === 404 && (await res.text()).includes("No data")) return { rates: [], url };
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return { rates: parseNorgesBankCsv(await res.text()), url };
}
