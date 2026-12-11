import { describe, expect, it } from "vitest";
import { SHARE_TAX_RATE, taxLossSummary } from "@/lib/finance/tax";
import type { AccountInfo, ScopePosition } from "@/lib/finance/valuation";

const accounts = new Map<string, AccountInfo>([
  ["ord", { id: "ord", name: "Stocks account", profileId: "darius", accountType: "ordinary", broker: null }],
  ["ask", { id: "ask", name: "ASK account", profileId: "darius", accountType: "ASK", broker: null }],
  ["rona", { id: "rona", name: "Main", profileId: "rona", accountType: "ordinary", broker: null }],
]);

type Slice = { accountId: string; quantity: string; costNok: string };

function pos(ticker: string, slices: Slice[], price: string | null, fxRate: string | null, opts: { stale?: boolean } = {}): ScopePosition {
  return {
    instrument: { id: ticker.toLowerCase(), ticker, mic: "XNAS", name: `${ticker} Inc`, currency: "USD", sector: null, country: null },
    active: slices.some((s) => Number(s.quantity) > 0),
    accounts: slices.map((s) => ({ ...s, accountName: accounts.get(s.accountId)!.name, profileId: accounts.get(s.accountId)!.profileId, costNative: "0", realizedNok: "0", txCount: 1, bankruptAt: null, convertedAt: null })),
    quote: price ? { price, currency: "USD", marketTimestamp: "2026-12-10T21:00:00Z", provider: "t", sourceUrl: null, quoteType: "close", session: "closed", delayMinutes: null, status: opts.stale ? "stale" : "valid" } : { status: "missing" },
    fx: { status: fxRate ? "valid" : "missing", rate: fxRate, date: fxRate ? "2026-12-10" : null },
  } as unknown as ScopePosition;
}

describe("tax-loss overview", () => {
  it("uses the 2026 Norwegian rate of 22 % × 1.72", () => {
    expect(SHARE_TAX_RATE[2026]).toBe("0.3784");
  });

  it("lists ordinary-account holdings below cost with the deduction value, largest loss first", () => {
    const s = taxLossSummary(
      [
        pos("LOSS", [{ accountId: "ord", quantity: "10", costNok: "2000" }], "10", "10"), // value 1 000 → loss 1 000
        pos("BIG", [{ accountId: "ord", quantity: "5", costNok: "10000" }], "100", "10"), // value 5 000 → loss 5 000
        pos("GAIN", [{ accountId: "ord", quantity: "1", costNok: "100" }], "50", "10"), // value 500 → gain, left out
      ],
      accounts,
      2026,
    );
    expect(s.rows.map((r) => [r.ticker, r.lossNok, r.taxValueNok])).toEqual([
      ["BIG", "5000", "1892"],
      ["LOSS", "1000", "378.4"],
    ]);
    expect(s.totalLossNok).toBe("6000");
    expect(s.totalTaxValueNok).toBe("2270.4");
    expect(s.askExcluded).toBe(false);
  });

  it("leaves out ASK holdings and closed positions, and flags it", () => {
    const s = taxLossSummary(
      [
        pos("MIX", [{ accountId: "ord", quantity: "1", costNok: "300" }, { accountId: "ask", quantity: "10", costNok: "5000" }], "10", "10"),
        pos("SOLD", [{ accountId: "ord", quantity: "0", costNok: "0" }], "1", "10"),
      ],
      accounts,
      2026,
    );
    expect(s.rows.map((r) => [r.ticker, r.accountId, r.lossNok])).toEqual([["MIX", "ord", "200"]]);
    expect(s.askExcluded).toBe(true);
  });

  it("reports unpriced holdings instead of guessing, and marks stale prices", () => {
    const s = taxLossSummary(
      [pos("NOPRICE", [{ accountId: "ord", quantity: "1", costNok: "100" }], null, "10"), pos("OLD", [{ accountId: "rona", quantity: "1", costNok: "100" }], "1", "10", { stale: true })],
      accounts,
      2026,
    );
    expect(s.unpricedTickers).toEqual(["NOPRICE"]);
    expect(s.rows).toMatchObject([{ ticker: "OLD", profileId: "rona", stalePrice: true }]);
  });

  it("shows losses without a tax value for a year whose rate is not known", () => {
    const s = taxLossSummary([pos("LOSS", [{ accountId: "ord", quantity: "1", costNok: "100" }], "1", "10")], accounts, 2099);
    expect(s.rate).toBeNull();
    expect(s.rows[0]).toMatchObject({ lossNok: "90", taxValueNok: null });
    expect(s.totalTaxValueNok).toBeNull();
  });
});
