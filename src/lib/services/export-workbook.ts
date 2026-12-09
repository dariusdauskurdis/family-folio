import type { Db } from "../db/client";
import { osloDate } from "../finance/cash";
import type { Scope } from "../validation";
import { type Cell, type Column, excelDate, type Sheet } from "../xlsx";
import { buildDashboard, loadLedger, type PositionView, type TransactionView, transactionViews } from "./dashboard-data";

/**
 * Excel export: the Portfolio sheet (every company ever held, as in the dashboard table) and the
 * Transactions sheet (every trade in the selected portfolio/account). Values come from the same
 * application calculations as the dashboard; nothing is recomputed here.
 */

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
/** "12.5" (percent) → 0.125 for a percentage-formatted cell. */
const share = (v: string | null | undefined): number | null => {
  const x = num(v);
  return x === null ? null : x / 100;
};
const day = (iso: string | null | undefined): number | null => (iso ? excelDate(iso.length === 10 ? iso : osloDate(iso)) : null);

function status(p: PositionView): string {
  if (p.active) return "Holding";
  if (p.bankruptAt) return "Bankrupt";
  if (p.convertedAt) return "Converted";
  return "Sold";
}

const PORTFOLIO_COLUMNS: Column[] = [
  { header: "Ticker", width: 10 },
  { header: "Company", width: 32 },
  { header: "Exchange", width: 10 },
  { header: "Status", width: 11 },
  { header: "Shares", width: 11, format: "number" },
  { header: "Currency", width: 10 },
  { header: "Avg. cost", width: 12, format: "price" },
  { header: "Current price", width: 14, format: "price" },
  { header: "Price date", width: 12, format: "date" },
  { header: "Value (NOK)", width: 14, format: "int" },
  { header: "Allocation", width: 12, format: "alloc" },
  { header: "Cost basis (NOK)", width: 17, format: "int" },
  { header: "Realized P/L (NOK)", width: 18, format: "int" },
];

const TYPE_LABEL: Partial<Record<TransactionView["type"], string>> = {
  CASH_IN_LIEU: "FRACTION PAID",
  CASH_DISTRIBUTION: "CASH PAID",
  CONVERT_OUT: "EXCHANGED OUT",
  CONVERT_IN: "EXCHANGED IN",
};

export function buildExportSheets(db: Db, scope: Scope, now: Date, accountId: string | null): Sheet[] {
  const snap = loadLedger(db);
  const v = buildDashboard(db, scope, now, snap, accountId);
  const alloc = new Map(v.allocation.slices.map((s) => [s.instrumentId, s.pct]));
  const positions = [...v.positions.filter((p) => p.active), ...v.positions.filter((p) => !p.active)];

  const portfolioRows: Cell[][] = positions.map((p) => {
    const q = "price" in p.quote ? p.quote : null;
    return [
      p.instrument.ticker,
      p.instrument.name,
      p.instrument.mic,
      status(p),
      num(p.quantity),
      p.instrument.currency,
      p.active ? num(p.avgCostNative) : null,
      p.active && q ? num(q.price) : null,
      p.active && q ? day(q.marketTimestamp) : null,
      p.active ? num(p.valueNok) : null,
      p.active ? share(alloc.get(p.instrument.id)) : null,
      p.active ? num(p.costNok) : null,
      num(p.realizedNok),
    ];
  });
  const m = v.metrics;
  const priced = m.pricedCount > 0;
  const totals: Cell[] = [
    m.unpricedTickers.length ? "Total (priced holdings)" : "Total",
    null, null, null, null, null, null, null, null,
    priced ? num(m.valueNok) : null,
    v.allocation.slices.length ? 1 : null,
    num(m.openCostNok),
    num(m.realizedNok),
  ];

  const family = scope === "family";
  const txColumns: Column[] = [
    { header: "Date", width: 12, format: "date" },
    ...(family ? [{ header: "Owner", width: 10 }] : []),
    { header: "Account", width: 22 },
    { header: "Ticker", width: 10 },
    { header: "Company", width: 30 },
    { header: "Type", width: 16 },
    { header: "Shares", width: 11, format: "number" },
    { header: "Price", width: 12, format: "price" },
    { header: "Currency", width: 10 },
    { header: "Fee", width: 10, format: "price" },
    { header: "Fee currency", width: 13 },
    { header: "FX rate (NOK)", width: 14, format: "number" },
    { header: "FX source", width: 11 },
    { header: "Settlement (NOK)", width: 17, format: "money" },
    { header: "Broker reference", width: 18 },
    { header: "Notes", width: 40 },
  ];
  const txRows: Cell[][] = transactionViews(db, snap, scope, undefined, v.accountId).map((t) => {
    const split = t.type === "SPLIT";
    const noPrice = split || t.type === "BANKRUPTCY" || t.type === "CONVERT_OUT";
    return [
      day(t.executedAt),
      ...(family ? [t.ownerName] : []),
      t.accountName,
      t.ticker,
      snap.instruments.get(t.instrumentId)?.name ?? null,
      split ? `SPLIT ${t.quantity}-for-${t.price}` : TYPE_LABEL[t.type] ?? t.type,
      split ? null : num(t.quantity),
      noPrice ? null : num(t.price),
      noPrice ? null : t.currency,
      noPrice ? null : num(t.feeAmount),
      noPrice ? null : t.feeCurrency,
      t.fxSource === "base" || noPrice ? null : num(t.fxRate),
      t.fxSource === "base" || noPrice ? null : t.fxSource,
      num(t.settlementNok),
      t.brokerReference,
      t.notes,
    ];
  });

  return [
    { name: "Portfolio", columns: PORTFOLIO_COLUMNS, rows: portfolioRows, totals: positions.length ? totals : undefined },
    { name: "Transactions", columns: txColumns, rows: txRows },
  ];
}
