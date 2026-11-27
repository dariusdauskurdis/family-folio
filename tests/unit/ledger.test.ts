import { describe, expect, it } from "vitest";
import { buildPositions, LedgerError, type LedgerTx, positionKey, validateLedger, averageCostNative } from "@/lib/finance/ledger";
import { aggregateScope, computeAllocation, computeMetrics, type InstrumentInfo, type QuoteInput } from "@/lib/finance/valuation";

let seq = 0;
function tx(p: Partial<LedgerTx> & Pick<LedgerTx, "type" | "quantity" | "price">): LedgerTx {
  seq++;
  return {
    id: `t${seq}`,
    accountId: "acc-d",
    instrumentId: "usd1",
    executedAt: `2026-01-${String(seq).padStart(2, "0")}T12:00:00.000Z`,
    sequence: seq,
    currency: "USD",
    feeAmount: "0",
    feeCurrency: "USD",
    fxRate: "10",
    ...p,
  };
}

describe("moving weighted-average ledger — specification example", () => {
  const buy = tx({ type: "BUY", quantity: "10", price: "100", feeAmount: "5", fxRate: "10" });
  const sell = tx({ type: "SELL", quantity: "4", price: "120", feeAmount: "2", fxRate: "11" });

  it("computes acquisition cost including fees at execution FX", () => {
    const pos = buildPositions([buy]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.costNok.toFixed()).toBe("10050");
    expect(pos.costNative.toFixed()).toBe("1005");
    expect(averageCostNative(pos)!.toFixed()).toBe("100.5");
  });

  it("computes proceeds, removed cost and realized gain exactly", () => {
    const pos = buildPositions([buy, sell]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.proceedsNok.toFixed()).toBe("5258");
    expect(pos.realizedNok.toFixed()).toBe("1238");
    expect(pos.quantity.toFixed()).toBe("6");
    expect(pos.costNok.toFixed()).toBe("6030");
  });

  it("values the remaining position and unrealized gain", () => {
    const positions = buildPositions([buy, sell]);
    const instruments = new Map<string, InstrumentInfo>([["usd1", { id: "usd1", ticker: "TEST", mic: "XNAS", name: "Test", currency: "USD", sector: null, country: null }]]);
    const quote: QuoteInput = { instrumentId: "usd1", price: "130", currency: "USD", marketTimestamp: "2026-11-27T15:00:00Z", retrievedAt: "2026-11-27T15:20:00Z", provider: "test", sourceUrl: null, quoteType: "delayed", session: "regular", delayMinutes: 15 };
    const [p] = aggregateScope({
      positions: positions.values(),
      accountIds: new Set(["acc-d"]),
      accounts: new Map([["acc-d", { id: "acc-d", name: "Main", profileId: "darius", accountType: "ordinary", broker: null }]]),
      instruments,
      instrumentOrder: ["usd1"],
      quotes: new Map([["usd1", quote]]),
      fx: new Map([["USD", { currency: "USD", date: "2026-11-27", rate: "11", provider: "test", retrievedAt: "2026-11-27T16:00:00Z" }]]),
      now: new Date("2026-11-27T16:00:00Z"),
    });
    expect(p!.valueNok).toBe("8580");
    expect(p!.unrealizedNok).toBe("2550");
    expect(p!.realizedNok).toBe("1238");
    expect(p!.quote.status).toBe("delayed");
  });
});

describe("ledger edge cases", () => {
  it("resets cost to exactly zero on full closure and keeps realized P/L", () => {
    const txs = [
      tx({ type: "BUY", quantity: "3", price: "10", fxRate: "10.123456" }),
      tx({ type: "SELL", quantity: "1", price: "11", fxRate: "10.5" }),
      tx({ type: "SELL", quantity: "2", price: "12", fxRate: "10.7" }),
    ];
    const pos = buildPositions(txs).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.isZero()).toBe(true);
    expect(pos.costNok.isZero()).toBe(true);
    expect(pos.costNative.isZero()).toBe(true);
    // proceeds 115.5 + 256.8 = 372.3; cost 303.70368 → realized 68.59632
    expect(pos.realizedNok.toFixed()).toBe("68.59632");
  });

  it("reopens a closed position with a fresh cost basis", () => {
    const txs = [
      tx({ type: "BUY", quantity: "2", price: "10" }),
      tx({ type: "SELL", quantity: "2", price: "15" }),
      tx({ type: "BUY", quantity: "1", price: "20", fxRate: "11" }),
    ];
    const pos = buildPositions(txs).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("1");
    expect(pos.costNok.toFixed()).toBe("220");
    expect(pos.realizedNok.toFixed()).toBe("100");
  });

  it("handles fractional shares without float error", () => {
    const txs = [
      tx({ type: "BUY", quantity: "0.1", price: "0.2" }),
      tx({ type: "BUY", quantity: "0.2", price: "0.1" }),
      tx({ type: "SELL", quantity: "0.3", price: "0.3" }),
    ];
    const pos = buildPositions(txs).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("0");
    expect(pos.realizedNok.toFixed()).toBe("0.5"); // (0.09 - 0.04) * 10
  });

  it("supports NOK fees on foreign trades", () => {
    const pos = buildPositions([tx({ type: "BUY", quantity: "1", price: "100", feeAmount: "39", feeCurrency: "NOK", fxRate: "10" })]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.costNok.toFixed()).toBe("1039");
    expect(pos.costNative.toFixed()).toBe("103.9");
  });

  it("rejects fee currencies other than instrument currency or NOK", () => {
    expect(() => buildPositions([tx({ type: "BUY", quantity: "1", price: "1", feeAmount: "1", feeCurrency: "EUR" })])).toThrow(LedgerError);
  });

  it("rejects overselling", () => {
    const err = validateLedger([tx({ type: "BUY", quantity: "1", price: "1" }), tx({ type: "SELL", quantity: "1.0001", price: "1" })]);
    expect(err?.code).toBe("OVERSELL");
  });

  it("rejects a backdated sell that predates the buy", () => {
    const buy = tx({ type: "BUY", quantity: "5", price: "1", executedAt: "2026-03-01T10:00:00.000Z" });
    const backdatedSell = tx({ type: "SELL", quantity: "1", price: "1", executedAt: "2026-02-01T10:00:00.000Z" });
    expect(validateLedger([buy, backdatedSell])?.code).toBe("OVERSELL");
  });

  it("uses sequence for deterministic same-time ordering", () => {
    const at = "2026-05-05T10:00:00.000Z";
    const buy = tx({ type: "BUY", quantity: "1", price: "1", executedAt: at });
    const sell = tx({ type: "SELL", quantity: "1", price: "1", executedAt: at });
    expect(validateLedger([sell, buy])).toBeNull();
    expect(validateLedger([{ ...sell, sequence: 0 }, buy])?.code).toBe("OVERSELL");
  });

  it("keeps accounts separate (no cross-account netting)", () => {
    const txs = [
      tx({ type: "BUY", quantity: "1", price: "1", accountId: "a1" }),
      tx({ type: "SELL", quantity: "1", price: "1", accountId: "a2" }),
    ];
    expect(validateLedger(txs)?.code).toBe("OVERSELL");
  });
});

describe("scope aggregation", () => {
  const instruments = new Map<string, InstrumentInfo>([
    ["shared", { id: "shared", ticker: "SHR", mic: "XNAS", name: "Shared Co", currency: "USD", sector: null, country: null }],
    ["eur", { id: "eur", ticker: "EUR1", mic: "XAMS", name: "Euro Co", currency: "EUR", sector: null, country: null }],
    ["closed", { id: "closed", ticker: "CLS", mic: "XOSL", name: "Closed Co", currency: "NOK", sector: null, country: null }],
  ]);
  const accounts = new Map([
    ["d1", { id: "d1", name: "D main", profileId: "darius", accountType: "ordinary", broker: null }],
    ["d2", { id: "d2", name: "D ASK", profileId: "darius", accountType: "ASK", broker: null }],
    ["r1", { id: "r1", name: "R main", profileId: "rona", accountType: "ordinary", broker: null }],
  ]);
  const txs = [
    tx({ type: "BUY", accountId: "d1", instrumentId: "shared", quantity: "2", price: "100", fxRate: "10" }),
    tx({ type: "BUY", accountId: "d2", instrumentId: "shared", quantity: "1", price: "100", fxRate: "10" }),
    tx({ type: "BUY", accountId: "r1", instrumentId: "shared", quantity: "1.5", price: "200", fxRate: "10" }),
    tx({ type: "BUY", accountId: "r1", instrumentId: "eur", quantity: "1", price: "50", currency: "EUR", feeCurrency: "EUR", fxRate: "11" }),
    tx({ type: "BUY", accountId: "d1", instrumentId: "closed", quantity: "10", price: "10", currency: "NOK", feeCurrency: "NOK", fxRate: "1" }),
    tx({ type: "SELL", accountId: "d1", instrumentId: "closed", quantity: "10", price: "12", currency: "NOK", feeCurrency: "NOK", fxRate: "1" }),
  ];
  const positions = buildPositions(txs);
  const now = new Date("2026-11-27T16:00:00Z");
  const quotes = new Map<string, QuoteInput>([
    ["shared", { instrumentId: "shared", price: "150", currency: "USD", marketTimestamp: "2026-11-27T15:00:00Z", retrievedAt: "2026-11-27T15:00:00Z", provider: "t", sourceUrl: null, quoteType: "close", session: "closed", delayMinutes: null }],
  ]);
  const fx = new Map([["USD", { currency: "USD", date: "2026-11-27", rate: "10", provider: "t", retrievedAt: "x" }]]);
  const run = (ids: string[]) => aggregateScope({ positions: positions.values(), accountIds: new Set(ids), accounts, instruments, instrumentOrder: ["shared", "eur", "closed"], quotes, fx, now });

  it("family shows a shared instrument once with combined quantity", () => {
    const family = run(["d1", "d2", "r1"]);
    const shared = family.filter((p) => p.instrument.id === "shared");
    expect(shared).toHaveLength(1);
    expect(shared[0]!.quantity).toBe("4.5");
    expect(shared[0]!.accounts.map((a) => a.profileId).sort()).toEqual(["darius", "darius", "rona"]);
  });

  it("personal scopes are isolated", () => {
    const darius = run(["d1", "d2"]);
    expect(darius.find((p) => p.instrument.id === "shared")!.quantity).toBe("3");
    expect(darius.find((p) => p.instrument.id === "eur")).toBeUndefined();
  });

  it("does not treat missing quotes or FX as zero; metrics disclose partial totals", () => {
    const family = run(["d1", "d2", "r1"]);
    const eur = family.find((p) => p.instrument.id === "eur")!;
    expect(eur.valueNok).toBeNull();
    expect(eur.fx.status).toBe("missing");
    const m = computeMetrics(family);
    expect(m.activeCount).toBe(2);
    expect(m.unpricedTickers).toEqual(["EUR1"]);
    expect(m.valueNok).toBe("6750");
    expect(m.openCostNok).toBe(String(3000 + 3000 + 550));
    expect(m.unrealizedNok).toBe("750");
    expect(m.realizedNok).toBe("20");
    const alloc = computeAllocation(family);
    expect(alloc.complete).toBe(false);
    expect(alloc.missingTickers).toEqual(["EUR1"]);
    expect(alloc.slices.map((s) => s.pct)).toEqual(["100"]);
  });

  it("closed positions are inactive with zero value and no average cost", () => {
    const closed = run(["d1"]).find((p) => p.instrument.id === "closed")!;
    expect(closed.active).toBe(false);
    expect(closed.valueNok).toBe("0");
    expect(closed.avgCostNative).toBeNull();
    expect(closed.realizedNok).toBe("20");
  });

  it("flags stale quotes", () => {
    const stale = aggregateScope({ positions: positions.values(), accountIds: new Set(["d1"]), accounts, instruments, instrumentOrder: [], quotes, fx, now: new Date("2026-12-20T00:00:00Z") });
    const s = stale.find((p) => p.instrument.id === "shared")!;
    expect(s.quote.status).toBe("stale");
    expect(s.fx.status).toBe("stale");
    expect(computeMetrics(stale).staleTickers).toContain("SHR");
  });
});

describe("stock splits", () => {
  it("multiplies shares on a 3-for-1 split and keeps total cost, so a post-split sale is not an oversell", () => {
    const buy = tx({ type: "BUY", quantity: "20", price: "900", feeAmount: "0", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "3", price: "1", fxRate: "1" });
    const sell = tx({ type: "SELL", quantity: "60", price: "300", feeAmount: "0", fxRate: "10" });
    const afterSplit = buildPositions([buy, split]).get(positionKey("acc-d", "usd1"))!;
    expect(afterSplit.quantity.toFixed()).toBe("60");
    expect(afterSplit.costNok.toFixed()).toBe("180000");
    expect(afterSplit.costNative.toFixed()).toBe("18000");
    expect(averageCostNative(afterSplit)!.toFixed()).toBe("300");
    expect(afterSplit.realizedNok.toFixed()).toBe("0");
    const closed = buildPositions([buy, split, sell]).get(positionKey("acc-d", "usd1"))!;
    expect(closed.quantity.toFixed()).toBe("0");
    expect(closed.realizedNok.toFixed()).toBe("0");
  });

  it("handles a 1-for-30 reverse split exactly", () => {
    const buy = tx({ type: "BUY", quantity: "60", price: "1", feeAmount: "0", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "1", price: "30", fxRate: "1" });
    const pos = buildPositions([buy, split]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("2");
    expect(pos.costNok.toFixed()).toBe("600");
  });

  it("still rejects a sale that exceeds split-adjusted holdings", () => {
    const buy = tx({ type: "BUY", quantity: "2", price: "900", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "3", price: "1", fxRate: "1" });
    const sell = tx({ type: "SELL", quantity: "7", price: "300", fxRate: "10" });
    expect(validateLedger([buy, split, sell])?.code).toBe("OVERSELL");
  });

  it("rejects a split with a fee", () => {
    const buy = tx({ type: "BUY", quantity: "1", price: "1", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "3", price: "1", fxRate: "1", feeAmount: "1" });
    expect(validateLedger([buy, split])?.code).toBe("INVALID_VALUE");
  });
});
