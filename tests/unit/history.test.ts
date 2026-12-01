import { describe, expect, it } from "vitest";
import { buildHistory, lookupAsOf } from "@/lib/finance/history";
import type { LedgerTx } from "@/lib/finance/ledger";

const base = { accountId: "a", currency: "USD", feeAmount: "0", feeCurrency: "USD", fxRate: "10", price: "1" };
const txs: LedgerTx[] = [
  { ...base, id: "1", instrumentId: "i1", type: "BUY", executedAt: "2026-01-05T15:00:00Z", sequence: 1, quantity: "2" },
  { ...base, id: "2", instrumentId: "i1", type: "SELL", executedAt: "2026-01-07T15:00:00Z", sequence: 2, quantity: "1" },
];
const closes = new Map([["i1", [
  { date: "2026-01-02", value: "9" },
  { date: "2026-01-05", value: "10" },
  { date: "2026-01-06", value: "11" },
  { date: "2026-01-07", value: "12" },
  { date: "2026-01-20", value: "13" },
]]]);
const fx = new Map([["USD", [{ date: "2026-01-05", value: "10" }, { date: "2026-01-07", value: "11" }]]]);

describe("portfolio history", () => {
  it("uses only real observations from the first transaction date, reflecting holdings as of each date", () => {
    const h = buildHistory({ txs, instrumentCurrency: new Map([["i1", "USD"]]), instrumentTicker: new Map([["i1", "AAA"]]), closes, fx, today: "2026-01-31" });
    expect(h.points.map((p) => p.date)).toEqual(["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-20"]);
    expect(h.points[0]!.valueNok).toBe(200);
    expect(h.points[1]!.valueNok).toBe(220);
    expect(h.points[2]!.valueNok).toBe(132);
    // FX last observed 2026-01-07, 13 days earlier than 2026-01-20 => gap, not interpolated
    expect(h.points[3]!.valueNok).toBeNull();
    expect(h.points[3]!.missing).toEqual(["AAA"]);
    expect(h.points[3]!.partialNok).toBeNull(); // nothing priced → no partial value either
    expect(h.gapDays).toBe(1);
  });

  it("returns no points without transactions and never leaks future data", () => {
    expect(buildHistory({ txs: [], instrumentCurrency: new Map(), instrumentTicker: new Map(), closes, fx, today: "2026-01-31" }).points).toEqual([]);
    const h = buildHistory({ txs, instrumentCurrency: new Map([["i1", "USD"]]), instrumentTicker: new Map(), closes, fx, today: "2026-01-06" });
    expect(h.points.at(-1)!.date).toBe("2026-01-06");
  });

  it("reports a labelled partial value when only some holdings are priced", () => {
    const two: LedgerTx[] = [...txs, { ...base, id: "3", instrumentId: "i2", type: "BUY", executedAt: "2026-01-05T15:00:00Z", sequence: 3, quantity: "1" }];
    const h = buildHistory({ txs: two, instrumentCurrency: new Map([["i1", "USD"], ["i2", "USD"]]), instrumentTicker: new Map([["i1", "AAA"], ["i2", "BBB"]]), closes, fx, today: "2026-01-10" });
    expect(h.points[0]!.valueNok).toBeNull();
    expect(h.points[0]!.partialNok).toBe(200);
    expect(h.points[0]!.missing).toEqual(["BBB"]);
  });

  it("lookupAsOf respects maximum carry-forward age", () => {
    const s = [{ date: "2026-01-01", value: "1" }];
    expect(lookupAsOf(s, "2026-01-05", 4)?.toFixed()).toBe("1");
    expect(lookupAsOf(s, "2026-01-06", 4)).toBeNull();
    expect(lookupAsOf(s, "2025-12-31", 4)).toBeNull();
  });
});

describe("negligible holdings without a current close", () => {
  it("values them at their last known close when worth ≤ 0.5 % of the day, and keeps the day complete", () => {
    const txs = [
      { id: "a", accountId: "acc", instrumentId: "big", type: "BUY" as const, executedAt: "2026-01-02T12:00:00Z", sequence: 1, quantity: "10", price: "100", currency: "NOK", feeAmount: "0", feeCurrency: "NOK", fxRate: "1" },
      { id: "b", accountId: "acc", instrumentId: "dust", type: "BUY" as const, executedAt: "2026-01-02T12:00:00Z", sequence: 2, quantity: "1000", price: "0.001", currency: "NOK", feeAmount: "0", feeCurrency: "NOK", fxRate: "1" },
    ];
    const closes = new Map([
      ["big", [{ date: "2026-01-05", value: "100" }, { date: "2026-03-02", value: "110" }]],
      ["dust", [{ date: "2026-01-05", value: "0.001" }]],
    ]);
    const h = buildHistory({ txs, instrumentCurrency: new Map([["big", "NOK"], ["dust", "NOK"]]), instrumentTicker: new Map([["big", "BIG"], ["dust", "DUST"]]), closes, fx: new Map(), today: "2026-03-31" });
    const march = h.points.find((p) => p.date === "2026-03-02")!;
    expect(march.valueNok).toBe(1101);
    expect(march.carried).toEqual(["DUST"]);
    expect(march.missing).toEqual([]);
  });

  it("keeps the day a gap when the unpriced holding is not negligible", () => {
    const txs = [
      { id: "a", accountId: "acc", instrumentId: "big", type: "BUY" as const, executedAt: "2026-01-02T12:00:00Z", sequence: 1, quantity: "10", price: "100", currency: "NOK", feeAmount: "0", feeCurrency: "NOK", fxRate: "1" },
      { id: "b", accountId: "acc", instrumentId: "mid", type: "BUY" as const, executedAt: "2026-01-02T12:00:00Z", sequence: 2, quantity: "10", price: "50", currency: "NOK", feeAmount: "0", feeCurrency: "NOK", fxRate: "1" },
    ];
    const closes = new Map([
      ["big", [{ date: "2026-01-05", value: "100" }, { date: "2026-03-02", value: "110" }]],
      ["mid", [{ date: "2026-01-05", value: "50" }]],
    ]);
    const h = buildHistory({ txs, instrumentCurrency: new Map([["big", "NOK"], ["mid", "NOK"]]), instrumentTicker: new Map([["big", "BIG"], ["mid", "MID"]]), closes, fx: new Map(), today: "2026-03-31" });
    const march = h.points.find((p) => p.date === "2026-03-02")!;
    expect(march.valueNok).toBeNull();
    expect(march.missing).toEqual(["MID"]);
  });
});
