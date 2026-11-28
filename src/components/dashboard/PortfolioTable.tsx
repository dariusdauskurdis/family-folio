"use client";

import { useMemo } from "react";
import type { DashboardView, PositionView } from "@/lib/services/dashboard-data";
import { actionBadgeClass, arrow, fmtDate, fmtDateTime, FX_STATUS_LABEL, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL } from "@/lib/format";
import { n, type SortColumn, useSort } from "./useSort";

export type Filter = "All" | "Active" | "Inactive" | "Bankrupt";

const FILTERS: { key: Filter; label: string; title: string }[] = [
  { key: "Active", label: "Holding now", title: "Companies you currently own shares in" },
  { key: "Inactive", label: "Sold", title: "Companies you held before but have fully sold or exchanged for another company's shares" },
  { key: "Bankrupt", label: "Bankrupt", title: "Companies that went bankrupt while you held them — the shares were written off" },
  { key: "All", label: "All", title: "Every company you have ever held" },
];

export function AiView({ p }: { p: PositionView }) {
  if (p.bankruptAt) return <span className="badge sell" title={`Bankrupt — shares written off on ${fmtDate(p.bankruptAt)}`}>BANKRUPT</span>;
  if (p.convertedAt) return <span className="badge neutral" title={`Converted into another company's shares on ${fmtDate(p.convertedAt)}`}>CONVERTED</span>;
  if (!p.active) return <span className="badge muted">CLOSED</span>;
  const r = p.recommendation;
  if (!r) return <span className="muted" title="No analysis imported for this portfolio">—</span>;
  return (
    <span className={actionBadgeClass(r.action)} title={`${r.rationale}${r.stale ? " (stale: transactions changed since this view)" : ""}`} style={r.stale ? { opacity: 0.6 } : undefined}>
      {r.action}{r.stale ? " · STALE" : ""}
    </span>
  );
}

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

const COLUMNS: SortColumn<PositionView>[] = [
  { key: "company", label: "Company", value: (p) => p.instrument.ticker },
  { key: "shares", label: "Shares", value: (p) => n(p.quantity) },
  { key: "avg", label: "Avg. cost", value: (p) => perShareNok(p.costNok, p), title: "Sorted by average cost per share in NOK" },
  { key: "price", label: "Current price", value: (p) => perShareNok(p.valueNok, p), title: "Sorted by price per share in NOK" },
  { key: "value", label: "Value (NOK)", value: (p) => (p.active ? n(p.valueNok) : 0) },
  { key: "pl", label: "Unrealized P/L", value: (p) => (p.active ? n(p.unrealizedNok) : n(p.realizedNok)) },
  { key: "ai", label: "AI view", value: (p) => (p.bankruptAt ? "BANKRUPT" : p.convertedAt ? "CONVERTED" : !p.active ? "CLOSED" : p.recommendation?.action ?? null) },
];

export function PortfolioTable({ view, filter, onFilter, onOpen }: { view: DashboardView; filter: Filter; onFilter: (f: Filter) => void; onOpen: (id: string) => void }) {
  const filtered = useMemo(() => view.positions.filter((p) => matchesFilter(p, filter)), [view.positions, filter]);
  const { sorted: rows, header } = useSort(filtered, COLUMNS);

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
            <tr>{COLUMNS.map(header)}</tr>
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
                <td>{qty(p.quantity)}</td>
                <td>{p.active && p.avgCostNative ? money(p.avgCostNative, p.instrument.currency) : "—"}</td>
                <td>{p.active ? <PriceCell p={p} /> : <span className="muted">—</span>}</td>
                <td>
                  {p.active ? (p.valueNok !== null ? nok(p.valueNok) : <span className="muted" title="Cannot value without a valid quote and FX rate">— <small>{p.fx.status === "missing" ? FX_STATUS_LABEL.missing : QUOTE_STATUS_LABEL[p.quote.status]}</small></span>) : nok(0)}
                </td>
                <td className={p.active ? gainClass(p.unrealizedNok) : ""}>
                  {p.active ? (
                    p.unrealizedNok !== null ? (
                      <>{arrow(p.unrealizedNok)}{nok(p.unrealizedNok, { signed: true })}<br /><small className={gainClass(p.unrealizedNok)}>{pct(p.unrealizedPct, { signed: true })}</small></>
                    ) : "—"
                  ) : (
                    <small className="muted">Realized {nok(p.realizedNok, { signed: true })}</small>
                  )}
                </td>
                <td><AiView p={p} /></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="muted" style={{ whiteSpace: "normal" }}>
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
    </section>
  );
}
