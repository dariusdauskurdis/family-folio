/**
 * Links to public pages for a company, so the dashboard does not repeat what is one click away
 * (price charts, intraday moves). Only the ticker and exchange go into the URL — never holdings.
 */

/** Google Finance exchange codes for the MICs used in FamilyFolio. */
const GOOGLE_EXCHANGE: Record<string, string> = {
  XNAS: "NASDAQ",
  XNYS: "NYSE",
  XASE: "NYSEAMERICAN",
  XOSL: "OSL",
  XSTO: "STO",
  SSME: "STO", // Nasdaq First North Sweden is listed under STO on Google Finance
  XLON: "LON",
};

/** Google Finance quote page (price chart) for a ticker on its exchange; a Google search when the exchange is not mapped. */
export function googleFinanceUrl(ticker: string, mic: string): string {
  const exchange = GOOGLE_EXCHANGE[mic.toUpperCase()];
  if (exchange) return `https://www.google.com/finance/quote/${encodeURIComponent(ticker)}:${exchange}`;
  return `https://www.google.com/search?q=${encodeURIComponent(`${ticker} stock price`)}`;
}
