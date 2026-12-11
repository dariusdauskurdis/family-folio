/**
 * Tax-loss overview for Norwegian personal taxpayers (informational, not tax advice).
 *
 * A loss realized on shares held in an ordinary account (not an ASK, aksjesparekonto) is deductible
 * against general income at 22 % × the upward adjustment factor (1.72 for 2025 and 2026), i.e. 37.84 %.
 * Losses inside an ASK are not deductible when sold — the account is only taxed on withdrawal — so
 * ASK holdings are left out.
 *
 * The figures assume the whole holding in that account is sold at the latest stored price and FX
 * rate, before fees. Selling everything makes the cost independent of FIFO vs average cost.
 */
import { dec, ZERO } from "./decimal";
import type { AccountInfo, ScopePosition } from "./valuation";

/**
 * Effective tax rate on share gains / value of a deductible share loss, per income year.
 * Source: Skatteetaten, "Faktor for oppjustering av gevinst/tap eller utbytte på aksjer"
 * (https://www.skatteetaten.no/satser/faktor-for-oppjustering-av-gevinsttap-eller-utbytte-pa-aksjer/).
 * Add a year once its rate is published; an unknown year shows losses without a tax value.
 */
export const SHARE_TAX_RATE: Readonly<Record<number, string>> = { 2025: "0.3784", 2026: "0.3784" };

export interface TaxLossRow {
  instrumentId: string;
  ticker: string;
  name: string;
  mic: string;
  accountId: string;
  accountName: string;
  profileId: string;
  quantity: string;
  costNok: string;
  valueNok: string;
  lossNok: string;
  /** lossNok × rate; null when the year's rate is unknown. */
  taxValueNok: string | null;
  /** The price used is older than the app's freshness limit. */
  stalePrice: boolean;
}

export interface TaxLossSummary {
  year: number;
  rate: string | null;
  rows: TaxLossRow[];
  totalLossNok: string;
  totalTaxValueNok: string | null;
  /** Tickers held in ordinary accounts that cannot be valued (no usable price or FX rate). */
  unpricedTickers: string[];
  /** True when some holdings were left out because they sit in an ASK. */
  askExcluded: boolean;
}

export function taxLossSummary(positions: readonly ScopePosition[], accounts: ReadonlyMap<string, AccountInfo>, year: number): TaxLossSummary {
  const rate = SHARE_TAX_RATE[year] ?? null;
  const rows: TaxLossRow[] = [];
  const unpriced = new Set<string>();
  let askExcluded = false;

  for (const p of positions) {
    if (!p.active) continue;
    const price = "price" in p.quote && p.quote.status !== "invalid" ? dec(p.quote.price) : null;
    const fx = p.fx.rate ? dec(p.fx.rate) : null;
    for (const a of p.accounts) {
      const quantity = dec(a.quantity);
      if (!quantity.greaterThan(0)) continue;
      const type = accounts.get(a.accountId)?.accountType;
      if (type === "ASK") {
        askExcluded = true;
        continue;
      }
      if (type !== "ordinary") continue;
      if (!price || !fx) {
        unpriced.add(p.instrument.ticker);
        continue;
      }
      const value = quantity.times(price).times(fx);
      const loss = dec(a.costNok).minus(value);
      if (!loss.greaterThan(0)) continue;
      rows.push({
        instrumentId: p.instrument.id,
        ticker: p.instrument.ticker,
        name: p.instrument.name,
        mic: p.instrument.mic,
        accountId: a.accountId,
        accountName: a.accountName,
        profileId: a.profileId,
        quantity: quantity.toFixed(),
        costNok: dec(a.costNok).toFixed(),
        valueNok: value.toFixed(),
        lossNok: loss.toFixed(),
        taxValueNok: rate ? loss.times(rate).toFixed() : null,
        stalePrice: p.quote.status === "stale",
      });
    }
  }

  rows.sort((x, y) => dec(y.lossNok).comparedTo(dec(x.lossNok)) || x.ticker.localeCompare(y.ticker));
  const totalLoss = rows.reduce((s, r) => s.plus(r.lossNok), ZERO);
  return {
    year,
    rate,
    rows,
    totalLossNok: totalLoss.toFixed(),
    totalTaxValueNok: rate ? totalLoss.times(rate).toFixed() : null,
    unpricedTickers: [...unpriced].sort(),
    askExcluded,
  };
}
