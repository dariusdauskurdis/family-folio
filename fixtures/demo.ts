/**
 * FICTIONAL demo data for `npm run demo:seed` and browser tests. Never used in production.
 * Companies, prices, news and sources are invented; URLs use the reserved example.com domain.
 * Price series are deterministic formulas, clearly labelled as fictional demo data.
 */

export const DEMO_INSTRUMENTS = {
  EXMS: { ticker: "EXMS", mic: "XNAS", name: "Example Microsystems (fictional)", currency: "USD", sector: "Semiconductors", country: "US" },
  FJRD: { ticker: "FJRD", mic: "XOSL", name: "Fjordvind Energy (fictional)", currency: "NOK", sector: "Utilities", country: "NO" },
  PLDR: { ticker: "PLDR", mic: "XAMS", name: "Polder Photonics (fictional)", currency: "EUR", sector: "Semiconductor equipment", country: "NL" },
  NRDC: { ticker: "NRDC", mic: "XSTO", name: "Nordcart Logistics (fictional)", currency: "SEK", sector: "Industrials", country: "SE" },
  GLCR: { ticker: "GLCR", mic: "XNYS", name: "Glacier Robotics (fictional)", currency: "USD", sector: "Industrials", country: "US" },
} as const;
export type DemoTicker = keyof typeof DEMO_INSTRUMENTS;

/** GLCR intentionally has no quote/history so the demo shows partial-coverage disclosures. */
export const PRICED: DemoTicker[] = ["EXMS", "FJRD", "PLDR", "NRDC"];

const BASE: Record<DemoTicker, number> = { EXMS: 110, FJRD: 48, PLDR: 610, NRDC: 92, GLCR: 40 };
const FX_BASE: Record<string, number> = { USD: 10.6, EUR: 11.6, SEK: 1.0 };

export function demoPrice(t: DemoTicker, dayIndex: number): number {
  const b = BASE[t];
  const k = t.charCodeAt(0) + t.charCodeAt(1);
  const v = b * (1 + 0.0009 * dayIndex + 0.06 * Math.sin(dayIndex / (11 + (k % 7))) + 0.025 * Math.cos(dayIndex / 3.7 + k));
  return Math.round(v * 100) / 100;
}

export function demoFx(currency: string, dayIndex: number): number {
  const b = FX_BASE[currency] ?? 1;
  return Math.round(b * (1 + 0.03 * Math.sin(dayIndex / 40) + 0.01 * Math.cos(dayIndex / 9)) * 10000) / 10000;
}

export interface DemoTx {
  owner: "darius" | "rona";
  account: string;
  accountType: "ordinary" | "ASK";
  ticker: DemoTicker;
  type: "BUY" | "SELL";
  daysAgo: number;
  quantity: string;
  fee: string;
}

export const DEMO_TRANSACTIONS: DemoTx[] = [
  { owner: "darius", account: "Demo ASK", accountType: "ASK", ticker: "EXMS", type: "BUY", daysAgo: 330, quantity: "30", fee: "1" },
  { owner: "darius", account: "Demo ASK", accountType: "ASK", ticker: "FJRD", type: "BUY", daysAgo: 300, quantity: "200", fee: "29" },
  { owner: "darius", account: "Demo ordinary", accountType: "ordinary", ticker: "NRDC", type: "BUY", daysAgo: 280, quantity: "50", fee: "39" },
  { owner: "darius", account: "Demo ordinary", accountType: "ordinary", ticker: "NRDC", type: "SELL", daysAgo: 120, quantity: "50", fee: "39" },
  { owner: "darius", account: "Demo ASK", accountType: "ASK", ticker: "EXMS", type: "SELL", daysAgo: 90, quantity: "10", fee: "1" },
  { owner: "darius", account: "Demo ASK", accountType: "ASK", ticker: "EXMS", type: "BUY", daysAgo: 40, quantity: "2.5", fee: "1" },
  { owner: "rona", account: "Demo ASK", accountType: "ASK", ticker: "PLDR", type: "BUY", daysAgo: 250, quantity: "6", fee: "5" },
  { owner: "rona", account: "Demo ASK", accountType: "ASK", ticker: "EXMS", type: "BUY", daysAgo: 200, quantity: "12", fee: "1" },
  { owner: "rona", account: "Demo ASK", accountType: "ASK", ticker: "GLCR", type: "BUY", daysAgo: 60, quantity: "25", fee: "1" },
];

export const DEMO_DAYS = 360;
