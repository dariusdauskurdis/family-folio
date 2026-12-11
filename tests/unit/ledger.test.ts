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

describe("broker settlement amount (Oppgjørsbeløp)", () => {
  it("uses the exact settled NOK for cost and proceeds, including charges like the SEC fee", () => {
    // DNB contract note: 5 × 415 USD, kurtasje 10 USD, SEC fee 0.05 USD, FX 9.8129 → 20 263.15 NOK.
    const buy = tx({ type: "BUY", quantity: "10", price: "380", feeAmount: "10", fxRate: "9.9", settlementNok: "37719.12" });
    const sell = tx({ type: "SELL", quantity: "5", price: "415", feeAmount: "98.13", feeCurrency: "NOK", fxRate: "9.8129", settlementNok: "20263.15" });
    const pos = buildPositions([buy, sell]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.investedNok.toFixed()).toBe("37719.12");
    expect(pos.proceedsNok.toFixed()).toBe("20263.15");
    expect(pos.realizedNok.toFixed()).toBe("1403.59"); // 20 263.15 − 37 719.12 / 2
    expect(pos.costNative.toFixed()).toBe("1905"); // native ledger unchanged: (10 × 380 + 10) / 2
  });

  it("falls back to quantity × price × FX ± fee without a settlement amount", () => {
    const sell = [tx({ type: "BUY", quantity: "5", price: "400", fxRate: "10" }), tx({ type: "SELL", quantity: "5", price: "415", feeAmount: "98.13", feeCurrency: "NOK", fxRate: "9.8129" })];
    expect(buildPositions(sell).get(positionKey("acc-d", "usd1"))!.proceedsNok.toFixed()).toBe("20263.6375");
  });

  it("books a cash distribution as realized without touching shares or cost", () => {
    // Rallybio: USD 13.90 per share on 2.625 shares, 15 % withheld, DNB net 301.28 NOK.
    const rows = [
      tx({ type: "BUY", quantity: "2.625", price: "30", fxRate: "10" }),
      tx({ type: "CASH_DISTRIBUTION", quantity: "2.625", price: "13.90", feeAmount: "5.473125", fxRate: "9.714205", settlementNok: "301.28" }),
    ];
    const pos = buildPositions(rows).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("2.625");
    expect(pos.costNok.toFixed()).toBe("787.5");
    expect(pos.realizedNok.toFixed()).toBe("301.28");
    const partial = [rows[0]!, tx({ type: "CASH_DISTRIBUTION", quantity: "1", price: "13.90", fxRate: "9.7" })];
    expect(validateLedger(partial)?.message).toMatch(/paid on all 2.625 shares held \(or the 2 whole shares\)/);
  });

  it("allows a distribution paid only on the whole shares (broker pays 2 of 2.625)", () => {
    // Fictional: 2 × 10 USD × FX 10 = 200 NOK, 30 NOK tax withheld (15 %), net 170.
    const rows = [
      tx({ type: "BUY", quantity: "2.625", price: "30", fxRate: "10" }),
      tx({ type: "CASH_DISTRIBUTION", quantity: "2", price: "10", feeAmount: "30", feeCurrency: "NOK", fxRate: "10", settlementNok: "170" }),
    ];
    const pos = buildPositions(rows).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("2.625");
    expect(pos.realizedNok.toFixed()).toBe("170");
  });

  it("rejects a settlement amount far from the computed amount (likely a typo)", () => {
    const rows = [tx({ type: "BUY", quantity: "5", price: "400", fxRate: "10" }), tx({ type: "SELL", quantity: "5", price: "415", feeAmount: "98.13", feeCurrency: "NOK", fxRate: "9.8129", settlementNok: "2026.31" })];
    expect(validateLedger(rows)?.message).toMatch(/settles 2026.31 NOK/);
  });
});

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

  it("closed positions report cost of the shares closed, result % and close time; open ones do not", () => {
    const darius = run(["d1"]);
    const closed = darius.find((p) => p.instrument.id === "closed")!;
    expect(closed).toMatchObject({ closedCostNok: "100", realizedPct: "20" });
    expect(closed.closedAt).not.toBeNull();
    const open = darius.find((p) => p.instrument.id === "shared")!;
    expect(open).toMatchObject({ closedAt: null, closedCostNok: null, realizedPct: null });
  });

  it("reports lifetime money in/out and total return per company and per scope", () => {
    const darius = run(["d1"]);
    const closed = darius.find((p) => p.instrument.id === "closed")!;
    expect(closed).toMatchObject({ investedNok: "100", proceedsNok: "120", netInvestedNok: "-20", totalReturnNok: "20" });
    const shared = darius.find((p) => p.instrument.id === "shared")!;
    expect(shared).toMatchObject({ investedNok: "2000", proceedsNok: "0", netInvestedNok: "2000", totalReturnNok: "1000" });

    const family = run(["d1", "d2", "r1"]);
    // An active position without a usable FX rate has no total return.
    expect(family.find((p) => p.instrument.id === "eur")!.totalReturnNok).toBeNull();
    const m = computeMetrics(family);
    expect(m.investedNok).toBe(String(2000 + 1000 + 3000 + 550 + 100));
    expect(m.proceedsNok).toBe("120");
    expect(m.netInvestedNok).toBe(String(6650 - 120));
    expect(m.totalReturnNok).toBe("770"); // realized 20 + unrealized of priced holdings 750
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

describe("bankruptcy write-offs", () => {
  const instruments = new Map<string, InstrumentInfo>([["usd1", { id: "usd1", ticker: "BUST", mic: "XNAS", name: "Bust Co", currency: "USD", sector: null, country: null }]]);
  const accounts = new Map([["acc-d", { id: "acc-d", name: "Main", profileId: "darius", accountType: "ordinary", broker: null }]]);
  const scope = (txs: LedgerTx[]) => aggregateScope({
    positions: buildPositions(txs).values(), accountIds: new Set(["acc-d"]), accounts, instruments, instrumentOrder: ["usd1"],
    quotes: new Map(), fx: new Map(), now: new Date("2026-11-27T16:00:00Z"),
  });

  it("writes off every share held and realizes the remaining cost as a loss", () => {
    const buy = tx({ type: "BUY", quantity: "10", price: "100", feeAmount: "5", fxRate: "10" }); // cost 10 050 NOK
    const sell = tx({ type: "SELL", quantity: "4", price: "120", fxRate: "10" }); // +780 realized, 6 030 cost left
    const bust = tx({ type: "BANKRUPTCY", quantity: "6", price: "0", fxRate: "1" });
    const pos = buildPositions([buy, sell, bust]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("0");
    expect(pos.costNok.toFixed()).toBe("0");
    expect(pos.realizedNok.toFixed()).toBe("-5250");
    expect(pos.bankruptAt).toBe(bust.executedAt);

    const [p] = scope([buy, sell, bust]);
    expect(p!.active).toBe(false);
    expect(p!.bankruptAt).toBe(bust.executedAt);
    expect(p!.valueNok).toBe("0");
    expect(computeMetrics([p!]).realizedNok).toBe("-5250");
    // Cost of everything closed: 10 050 NOK; −5 250 of it is lost.
    expect(p!).toMatchObject({ closedAt: bust.executedAt, closedCostNok: "10050", realizedPct: "-52.23880597014925373134328358208955223881" });
  });

  it("does not mark an ordinary full sale as bankrupt", () => {
    const buy = tx({ type: "BUY", quantity: "2", price: "10", fxRate: "10" });
    const sell = tx({ type: "SELL", quantity: "2", price: "10", fxRate: "10" });
    expect(scope([buy, sell])[0]!.bankruptAt).toBeNull();
  });

  it("must write off exactly the shares held", () => {
    const buy = tx({ type: "BUY", quantity: "10", price: "1", fxRate: "10" });
    expect(validateLedger([buy, tx({ type: "BANKRUPTCY", quantity: "9", price: "0", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
    expect(validateLedger([tx({ type: "BANKRUPTCY", quantity: "1", price: "0", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
  });

  it("rejects a non-zero price and any transaction after the write-off", () => {
    const buy = tx({ type: "BUY", quantity: "1", price: "1", fxRate: "10" });
    expect(validateLedger([buy, tx({ type: "BANKRUPTCY", quantity: "1", price: "1", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
    const bust = tx({ type: "BANKRUPTCY", quantity: "1", price: "0", fxRate: "1" });
    const after = tx({ type: "BUY", quantity: "1", price: "1", fxRate: "10" });
    expect(validateLedger([buy, bust, after])?.message).toMatch(/follow the bankruptcy/);
  });
});

describe("conversions (mergers / share exchanges)", () => {
  it("moves the whole holding out without realizing anything and carries the NOK cost into the new company", () => {
    const buy = tx({ type: "BUY", quantity: "320", price: "1", feeAmount: "100", feeCurrency: "NOK", fxRate: "10" }); // 3 300 NOK
    const out = tx({ type: "CONVERT_OUT", quantity: "320", price: "0", fxRate: "1" });
    const old = buildPositions([buy, out]).get(positionKey("acc-d", "usd1"))!;
    expect(old.quantity.toFixed()).toBe("0");
    expect(old.costNok.toFixed()).toBe("0");
    expect(old.realizedNok.toFixed()).toBe("0");
    expect(old.convertedAt).toBe(out.executedAt);

    const before = buildPositions([buy]).get(positionKey("acc-d", "usd1"))!;
    const inTx = tx({
      type: "CONVERT_IN", instrumentId: "usd2", quantity: "1", fxRate: before.costNok.dividedBy(before.costNative).toSignificantDigits(20).toFixed(),
      price: before.costNative.dividedBy(1).toSignificantDigits(20).toFixed(),
    });
    const fresh = buildPositions([inTx]).get(positionKey("acc-d", "usd2"))!;
    expect(fresh.quantity.toFixed()).toBe("1");
    expect(fresh.costNok.toDecimalPlaces(6).toFixed()).toBe("3300");
    expect(fresh.investedNok.toFixed()).toBe("0");
  });

  it("must remove exactly the shares held and allows later purchases", () => {
    const buy = tx({ type: "BUY", quantity: "10", price: "1", fxRate: "10" });
    expect(validateLedger([buy, tx({ type: "CONVERT_OUT", quantity: "9", price: "0", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
    const out = tx({ type: "CONVERT_OUT", quantity: "10", price: "0", fxRate: "1" });
    expect(validateLedger([buy, out, tx({ type: "BUY", quantity: "1", price: "1", fxRate: "10" })])).toBeNull();
  });

  it("a converted position is labelled converted, not bankrupt", () => {
    const instruments = new Map<string, InstrumentInfo>([["usd1", { id: "usd1", ticker: "OLD", mic: "XNAS", name: "Old Co", currency: "USD", sector: null, country: null }]]);
    const buy = tx({ type: "BUY", quantity: "5", price: "1", fxRate: "10" });
    const out = tx({ type: "CONVERT_OUT", quantity: "5", price: "0", fxRate: "1" });
    const [p] = aggregateScope({
      positions: buildPositions([buy, out]).values(), accountIds: new Set(["acc-d"]),
      accounts: new Map([["acc-d", { id: "acc-d", name: "Main", profileId: "darius", accountType: "ordinary", broker: null }]]),
      instruments, instrumentOrder: ["usd1"], quotes: new Map(), fx: new Map(), now: new Date("2026-11-27T16:00:00Z"),
    });
    expect(p!.active).toBe(false);
    expect(p!.convertedAt).toBe(out.executedAt);
    expect(p!.bankruptAt).toBeNull();
  });
});

describe("cash in lieu of fractional shares", () => {
  it("removes the whole position when a reverse split leaves only a fraction, dropping the cost without a realized loss", () => {
    const buy = tx({ type: "BUY", quantity: "50", price: "5", currency: "NOK", feeCurrency: "NOK", fxRate: "1" }); // 250 NOK
    const split = tx({ type: "SPLIT", quantity: "1", price: "100", currency: "NOK", feeCurrency: "NOK", fxRate: "1" });
    const cash = tx({ type: "CASH_IN_LIEU", quantity: "0.5", price: "0", currency: "NOK", feeCurrency: "NOK", fxRate: "1" });
    const pos = buildPositions([buy, split, cash]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("0");
    expect(pos.costNok.toFixed()).toBe("0");
    expect(pos.realizedNok.toFixed()).toBe("0");
    expect(pos.droppedCostNok.toFixed()).toBe("250");
    expect(pos.bankruptAt).toBeNull();
    // Later buys and sells are allowed (unlike after a bankruptcy).
    const later = tx({ type: "BUY", quantity: "100", price: "10", currency: "NOK", feeCurrency: "NOK", fxRate: "1" });
    expect(validateLedger([buy, split, cash, later])).toBeNull();
  });

  it("keeps the whole shares and books cash for the fraction", () => {
    const buy = tx({ type: "BUY", quantity: "21", price: "10", fxRate: "10" }); // 2 100 NOK
    const split = tx({ type: "SPLIT", quantity: "1", price: "2", fxRate: "1" }); // 10.5 shares
    const cash = tx({ type: "CASH_IN_LIEU", quantity: "0.5", price: "30", fxRate: "11" }); // 165 NOK
    const pos = buildPositions([buy, split, cash]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("10");
    expect(pos.costNok.toFixed()).toBe("2000");
    expect(pos.realizedNok.toFixed()).toBe("165"); // cash received; the 100 NOK cost is dropped, not realized
    expect(pos.droppedCostNok.toFixed()).toBe("100");
  });

  it("handles fractions without an exact decimal form (1 share, 1-for-60)", () => {
    const buy = tx({ type: "BUY", quantity: "1", price: "0.54", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "1", price: "60", fxRate: "1" });
    const cash = tx({ type: "CASH_IN_LIEU", quantity: "0.01666666666666666667", price: "0", fxRate: "1" });
    const pos = buildPositions([buy, split, cash]).get(positionKey("acc-d", "usd1"))!;
    expect(pos.quantity.toFixed()).toBe("0");
    expect(pos.realizedNok.toFixed()).toBe("0");
    expect(pos.droppedCostNok.toFixed()).toBe("5.4");
  });

  it("rejects a wrong fraction, a fee, or a zero price with FX ≠ 1", () => {
    const buy = tx({ type: "BUY", quantity: "10", price: "1", fxRate: "10" });
    const split = tx({ type: "SPLIT", quantity: "1", price: "4", fxRate: "1" }); // 2.5 shares
    expect(validateLedger([buy, split, tx({ type: "CASH_IN_LIEU", quantity: "0.4", price: "0", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
    expect(validateLedger([buy, tx({ type: "CASH_IN_LIEU", quantity: "0.5", price: "0", fxRate: "1" })])?.code).toBe("INVALID_VALUE");
    expect(validateLedger([buy, split, tx({ type: "CASH_IN_LIEU", quantity: "0.5", price: "1", fxRate: "10", feeAmount: "1" })])?.code).toBe("INVALID_VALUE");
    expect(validateLedger([buy, split, tx({ type: "CASH_IN_LIEU", quantity: "0.5", price: "0", fxRate: "10" })])?.code).toBe("INVALID_VALUE");
  });
});
