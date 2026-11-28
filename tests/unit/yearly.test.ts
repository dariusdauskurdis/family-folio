import { describe, expect, it } from "vitest";
import type { LedgerTx } from "@/lib/finance/ledger";
import { buildYearly } from "@/lib/finance/yearly";
import { dec } from "@/lib/finance/decimal";

let seq = 0;
function tx(p: Partial<LedgerTx> & Pick<LedgerTx, "type" | "quantity" | "price" | "executedAt">): LedgerTx {
  seq++;
  return { id: `t${seq}`, accountId: "acc-d", instrumentId: "usd1", sequence: seq, currency: "USD", feeAmount: "0", feeCurrency: "USD", fxRate: "10", ...p };
}

const instruments = new Map([
  ["usd1", { ticker: "AAA", name: "Alpha", currency: "USD" }],
  ["nok1", { ticker: "BBB", name: "Beta", currency: "NOK" }],
]);

describe("buildYearly", () => {
  const txs = [
    tx({ type: "BUY", quantity: "10", price: "100", executedAt: "2024-03-01T12:00:00Z" }), // cost 10 000 NOK
    tx({ type: "SELL", quantity: "4", price: "150", executedAt: "2025-06-01T12:00:00Z" }), // proceeds 6 000, removed 4 000 → +2 000
    tx({ type: "SELL", quantity: "2", price: "50", executedAt: "2026-02-01T12:00:00Z" }), // proceeds 1 000, removed 2 000 → −1 000
    tx({ type: "BUY", instrumentId: "nok1", currency: "NOK", feeCurrency: "NOK", fxRate: "1", quantity: "5", price: "20", executedAt: "2026-03-01T12:00:00Z" }),
  ];
  const closes = new Map([["usd1", [{ date: "2024-12-31", value: "120" }, { date: "2025-12-30", value: "130" }]]]);
  const fx = new Map([["USD", [{ date: "2024-12-31", value: "10" }, { date: "2025-12-31", value: "11" }]]]);
  const rows = buildYearly({
    txs,
    instruments,
    closes,
    fx,
    currentUnitNok: new Map([["usd1", dec("1500")]]), // nok1 has no current price
    today: "2026-11-28",
  });
  const byYear = new Map(rows.map((r) => [r.year, r]));

  it("gives a partial change over companies valued at both year-ends when one is unpriced", () => {
    const y = byYear.get(2026)!;
    expect(y.unrealizedChangeNok).toBeNull();
    // AAA: 4 × 1 500 − 4 000 = 2 000 now vs 6 × 130 × 11 − 6 000 = 2 580 at end-2025; BBB has no price now.
    expect(y.partialUnrealizedChangeNok).toBe("-580");
    expect(y.changeExcluded).toEqual(["BBB"]);
    expect(byYear.get(2025)!.partialUnrealizedChangeNok).toBeNull(); // complete years need no partial figure
  });

  it("keeps write-offs at zero when only sales realize P/L", () => {
    expect(byYear.get(2025)!.writeOffNok).toBe("0");
  });

  it("lists years newest first and marks the current year", () => {
    expect(rows.map((r) => r.year)).toEqual([2026, 2025, 2024]);
    expect(byYear.get(2026)!.isCurrent).toBe(true);
    expect(byYear.get(2026)!.asOf).toBe("2026-11-28");
  });

  it("attributes realized P/L to the year of the sell", () => {
    expect(byYear.get(2024)!.realizedNok).toBe("0");
    expect(byYear.get(2025)!.realizedNok).toBe("2000");
    expect(byYear.get(2025)!.sells).toBe(1);
    expect(byYear.get(2026)!.realizedNok).toBe("-1000");
  });

  it("values past year-ends with raw closes and FX (carrying over a non-trading 31 Dec)", () => {
    const y24 = byYear.get(2024)!;
    expect(y24.valueNok).toBe("12000"); // 10 × 120 × 10
    expect(y24.unrealizedNok).toBe("2000");
    expect(y24.unrealizedChangeNok).toBe("2000");
    const y25 = byYear.get(2025)!;
    expect(y25.openCostNok).toBe("6000");
    expect(y25.unrealizedNok).toBe("2580"); // 6 × 130 × 11 − 6 000
    expect(y25.unrealizedChangeNok).toBe("580");
  });

  it("leaves the current year incomplete when a holding has no price, with a partial figure", () => {
    const y26 = byYear.get(2026)!;
    expect(y26.unrealizedNok).toBeNull();
    expect(y26.unrealizedChangeNok).toBeNull();
    expect(y26.missing).toEqual(["BBB"]);
    expect(y26.partialUnrealizedNok).toBe("2000"); // 4 × 1 500 − 4 000
    const aaa = y26.instruments.find((r) => r.ticker === "AAA")!;
    expect(aaa).toMatchObject({ realizedNok: "-1000", sells: 1, quantity: "4", costNok: "4000", unrealizedNok: "2000" });
  });

  it("returns null year-end unrealized when no historical close exists", () => {
    const r = buildYearly({ txs: txs.slice(0, 1), instruments, closes: new Map(), fx: new Map(), currentUnitNok: new Map(), today: "2025-05-01" });
    expect(r.find((y) => y.year === 2024)!.unrealizedNok).toBeNull();
    expect(r.find((y) => y.year === 2024)!.missing).toEqual(["AAA"]);
  });
});

describe("buildYearly with a bankruptcy", () => {
  const rows = buildYearly({
    txs: [
      tx({ type: "BUY", quantity: "10", price: "100", executedAt: "2025-03-01T12:00:00Z" }), // cost 10 000 NOK
      tx({ type: "BANKRUPTCY", quantity: "10", price: "0", fxRate: "1", executedAt: "2026-04-01T21:59:00Z" }),
    ],
    instruments,
    closes: new Map([["usd1", [{ date: "2025-12-31", value: "50" }]]]),
    fx: new Map([["USD", [{ date: "2025-12-31", value: "10" }]]]),
    currentUnitNok: new Map(),
    today: "2026-11-28",
  });
  const y2026 = rows.find((r) => r.year === 2026)!;

  it("realizes the written-off cost in the bankruptcy year without counting a sale", () => {
    expect(y2026.realizedNok).toBe("-10000");
    expect(y2026.writeOffNok).toBe("-10000");
    expect(y2026.sells).toBe(0);
    expect(y2026.openCostNok).toBe("0");
    expect(y2026.instruments.find((i) => i.ticker === "AAA")!.realizedNok).toBe("-10000");
  });
});

describe("buildYearly with a fractional-share cash payout", () => {
  const rows = buildYearly({
    txs: [
      tx({ type: "BUY", quantity: "10", price: "100", executedAt: "2025-03-01T12:00:00Z" }), // cost 10 000 NOK
      tx({ type: "SPLIT", quantity: "1", price: "200", fxRate: "1", executedAt: "2026-04-19T22:00:00Z" }), // 0.05 shares
      tx({ type: "CASH_IN_LIEU", quantity: "0.05", price: "0", fxRate: "1", executedAt: "2026-04-19T22:00:00Z" }),
    ],
    instruments,
    closes: new Map([["usd1", [{ date: "2025-12-31", value: "50" }]]]),
    fx: new Map([["USD", [{ date: "2025-12-31", value: "10" }]]]),
    currentUnitNok: new Map(),
    today: "2026-11-28",
  });

  it("drops the cost in the payout year without realizing it or counting a sale (broker method)", () => {
    const y2026 = rows.find((r) => r.year === 2026)!;
    expect(y2026.realizedNok).toBe("0");
    expect(y2026.fractionNok).toBe("-10000");
    expect(y2026.writeOffNok).toBe("0");
    expect(y2026.sells).toBe(0);
    expect(y2026.openCostNok).toBe("0");
  });
});
