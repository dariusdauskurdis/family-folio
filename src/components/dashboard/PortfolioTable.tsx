"use client";

import { useMemo } from "react";
import type { DashboardView, PositionView } from "@/lib/services/dashboard-data";
import { fmtDate, fmtDateTime, FX_STATUS_LABEL, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL } from "@/lib/format";
import { n, type SortColumn, useSort } from "./useSort";

export type Filter = "All" | "Active" | "Inactive" | "Bankrupt";

const FILTERS: { key: Filter; label: string; title: string }[] = [
  { key: "Active", label: "Holding now", title: "Companies you currently own shares in" },
  { key: "Inactive", label: "Sold", title: "Companies you held before but have fully sold or exchanged for another company's shares" },
  { key: "Bankrupt", label: "Bankrupt", title: "Companies that went bankrupt while you held them — the shares were written off" },
  { key: "All", label: "All", title: "Every company you have ever held" },
];

export function PriceCell({ p }: { p: PositionView }) {
  if (!("price" in p.quote)) {
    return <span className="muted">{QUOTE_STATUS_LABEL[p.quote.status]}</span>;
  }
  const q = p.quote;
  const stale = q.status === "stale";
  // Source and time stay available on hover; the headline card shows the price date.
  const info = `${QUOTE_STATUS_LABEL[q.status]}${q.delayMinutes ? ` ${q.delayMinutes}m` : ""} · ${fmtDateTime(q.marketTimestamp)}`;
  return (
    <span title={info}>
      {money(q.price, q.currency)}
      {stale && <small style={{ color: "#976500" }} aria-label={info}> ⚠</small>}
    </span>
  );
}

function matchesFilter(p: PositionView, filter: Filter): boolean {
  switch (filter) {
    case "All": return true;
    case "Active": return p.active;
    case "Inactive": return !p.active && !p.bankruptAt;
    case "Bankrupt": return p.bankruptAt !== null;
  }
}

/** NOK per share, so prices and costs in different currencies sort together. */
function perShareNok(total: string | null, p: PositionView): number | null {
  const q = n(p.quantity), t = n(total);
  return p.active && q && t !== null ? t / q : null;
}

/** Share of the known securities value (cash not included); null when not held or not priced. */
type AllocationShare = (p: PositionView) => number | null;

const columns = (share: AllocationShare): SortColumn<PositionView>[] => [
  { key: "company", label: "Company", value: (p) => p.instrument.ticker },
  { key: "shares", label: "Shares", value: (p) => n(p.quantity) },
  { key: "avg", label: "Avg. cost", value: (p) => perShareNok(p.costNok, p), title: "Sorted by average cost per share in NOK" },
  { key: "price", label: "Current price", value: (p) => perShareNok(p.valueNok, p), title: "Sorted by price per share in NOK" },
  { key: "value", label: "Value (NOK)", value: (p) => (p.active ? n(p.valueNok) : 0) },
  { key: "allocBar", label: "Allocation", value: share, title: "Share of the portfolio's market value (cash not included)" },
  { key: "allocPct", label: "Allocation %", value: share, title: "Share of the portfolio's market value (cash not included)" },
];

/** Sold and Bankrupt views: what the closed holding cost, what it brought in, and the result. */
const closedColumns: SortColumn<PositionView>[] = [
  { key: "company", label: "Company", value: (p) => p.instrument.ticker },
  { key: "cost", label: "Cost (NOK)", value: (p) => n(p.closedCostNok), title: "What the shares that were sold or written off cost, incl. fees" },
  { key: "proceeds", label: "Sold for (NOK)", value: (p) => n(p.proceedsNok), title: "What the sales brought in after fees" },
  { key: "result", label: "Result (NOK)", value: (p) => n(p.realizedNok), title: "Realized profit or loss: sold for − cost" },
  { key: "resultPct", label: "Result %", value: (p) => n(p.realizedPct), title: "Result as a share of the cost" },
  { key: "closed", label: "Closed", value: (p) => p.closedAt, title: "When the last shares were sold, written off or exchanged" },
];

function ClosedCells({ p }: { p: PositionView }) {
  const how = p.bankruptAt ? "Written off" : p.convertedAt ? "Exchanged for shares" : "Sold";
  return (
    <>
      <td>{p.closedCostNok !== null ? nok(p.closedCostNok) : "—"}</td>
      <td>{n(p.proceedsNok) ? nok(p.proceedsNok) : <span className="muted">{p.bankruptAt ? "Nothing" : "—"}</span>}</td>
      <td className={gainClass(p.realizedNok)}>{nok(p.realizedNok, { signed: true })}</td>
      <td className={gainClass(p.realizedPct)}>{p.realizedPct !== null ? pct(p.realizedPct, { signed: true }) : "—"}</td>
      <td>
        {p.closedAt ? fmtDate(p.closedAt) : "—"}
        <br />
        <small>{how}</small>
      </td>
    </>
  );
}

export function PortfolioTable({ view, filter, onFilter, onOpen }: { view: DashboardView; filter: Filter; onFilter: (f: Filter) => void; onOpen: (id: string) => void }) {
  const filtered = useMemo(() => view.positions.filter((p) => matchesFilter(p, filter)), [view.positions, filter]);
  const alloc = view.allocation;
  const slices = useMemo(() => new Map(alloc.slices.map((s) => [s.instrumentId, s])), [alloc.slices]);
  const closedView = filter === "Inactive" || filter === "Bankrupt";
  const cols = useMemo(() => (closedView ? closedColumns : columns((p) => n(slices.get(p.instrument.id)?.pct))), [slices, closedView]);
  const { sorted: rows, header } = useSort(filtered, cols);

  return (
    <section className="card holdings" data-testid="portfolio-table">
      <div className="heading">
        <h2>Portfolio <small data-testid="portfolio-count">· {rows.length}</small></h2>
        <div className="ranges" role="group" aria-label="Filter companies">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className={f.key === filter ? "active" : ""} aria-pressed={f.key === filter} title={f.title} onClick={() => onFilter(f.key)} data-testid={`filter-${f.key}`}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>{cols.map(header)}</tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.instrument.id} className="clickable" onClick={() => onOpen(p.instrument.id)} data-testid={`row-${p.instrument.ticker}`}>
                <td>
                  <button type="button" className="link-button" onClick={(e) => { e.stopPropagation(); onOpen(p.instrument.id); }} aria-label={`Open details for ${p.instrument.name} (${p.instrument.ticker})`}>
                    <span className="symbol">{p.instrument.ticker}</span>
                  </button>
                  <br />
                  <small>{p.instrument.name} · {p.instrument.mic}</small>
                </td>
                {closedView ? (
                  <ClosedCells p={p} />
                ) : (
                  <>
                    <td>{qty(p.quantity)}</td>
                    <td>{p.active && p.avgCostNative ? money(p.avgCostNative, p.instrument.currency) : "—"}</td>
                    <td>{p.active ? <PriceCell p={p} /> : <span className="muted">—</span>}</td>
                    <td>
                      {p.active ? (p.valueNok !== null ? nok(p.valueNok) : <span className="muted" title="Cannot value without a valid quote and FX rate">— <small>{p.fx.status === "missing" ? FX_STATUS_LABEL.missing : QUOTE_STATUS_LABEL[p.quote.status]}</small></span>) : nok(0)}
                    </td>
                    <AllocationCells pct={slices.get(p.instrument.id)?.pct ?? null} active={p.active} />
                  </>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="muted" style={{ whiteSpace: "normal" }}>
                  {view.positions.length === 0
                    ? "No investments imported yet."
                    : filter === "Inactive" ? "No sold positions."
                    : filter === "Bankrupt" ? "None of your companies has gone bankrupt." : filter === "Active" ? "No companies held right now." : "No companies match this filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!alloc.complete && alloc.slices.length > 0 && (
        <p className="notice notice-inline" role="note" data-testid="allocation-partial">
          ⚠ Partial allocation: {alloc.missingTickers.join(", ")} {alloc.missingTickers.length > 1 ? "have" : "has"} no valid price or FX rate and {alloc.missingTickers.length > 1 ? "are" : "is"} excluded.
          Percentages are of known market value ({nok(alloc.totalKnownNok)}).
        </p>
      )}
    </section>
  );
}

function AllocationCells({ pct: share, active }: { pct: string | null; active: boolean }) {
  if (share === null) {
    const why = active ? "Not priced, so not part of the allocation" : undefined;
    return <><td className="muted" title={why}>—</td><td className="muted" title={why}>—</td></>;
  }
  return (
    <>
      <td>
        <span className="alloc-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Number(share))}%` }} /></span>
      </td>
      <td>{pct(share, { digits: 3 })}</td>
    </>
  );
}
