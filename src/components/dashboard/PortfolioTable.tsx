"use client";

import { useMemo, useState } from "react";
import type { DashboardView, PositionView } from "@/lib/services/dashboard-data";
import { actionBadgeClass, arrow, fmtDateTime, FX_STATUS_LABEL, gainClass, money, nok, num, pct, qty, QUOTE_STATUS_LABEL } from "@/lib/format";

export type Filter = "All" | "Active" | "Inactive";
type SortKey = "company" | "shares" | "value" | "pl";

export function AiView({ p }: { p: PositionView }) {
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
  return (
    <>
      {money(q.price, q.currency)}
      <br />
      <small style={q.status === "stale" ? { color: "#976500" } : undefined}>
        {q.status === "stale" ? "⚠ " : ""}{QUOTE_STATUS_LABEL[q.status]}{q.delayMinutes ? ` ${q.delayMinutes}m` : ""} · {fmtDateTime(q.marketTimestamp)}
      </small>
    </>
  );
}

function sortValue(p: PositionView, key: SortKey): number | string {
  switch (key) {
    case "company": return p.instrument.ticker;
    case "shares": return num(p.quantity) ?? 0;
    case "value": return num(p.valueNok) ?? -Infinity;
    case "pl": return num(p.unrealizedNok) ?? -Infinity;
  }
}

export function PortfolioTable({ view, filter, onFilter, onOpen }: { view: DashboardView; filter: Filter; onFilter: (f: Filter) => void; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    const list = view.positions.filter((p) => filter === "All" || (filter === "Active" ? p.active : !p.active));
    if (!sort) return list;
    return [...list].sort((a, b) => {
      const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [view.positions, filter, sort]);

  const header = (key: SortKey | null, label: string, num?: boolean) => {
    if (!key) return <th scope="col" className={num ? "num" : undefined}>{label}</th>;
    const dir = sort?.key === key ? sort.dir : 0;
    return (
      <th scope="col" className={num ? "num" : undefined} aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"}>
        <button type="button" className="sort-button" onClick={() => setSort(dir === 0 ? { key, dir: key === "company" ? 1 : -1 } : dir === -1 && key !== "company" ? { key, dir: 1 } : dir === 1 && key === "company" ? { key, dir: -1 } : null)}>
          {label}{dir === 1 ? " ↑" : dir === -1 ? " ↓" : ""}
        </button>
      </th>
    );
  };

  return (
    <section className="card holdings" data-testid="portfolio-table">
      <div className="heading">
        <h2>Portfolio <small data-testid="portfolio-count">· {rows.length}</small></h2>
        <div className="ranges" role="group" aria-label="Filter companies">
          {(["All", "Active", "Inactive"] as const).map((f) => (
            <button key={f} type="button" className={f === filter ? "active" : ""} aria-pressed={f === filter} onClick={() => onFilter(f)} data-testid={`filter-${f}`}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              {header("company", "Company")}
              {header("shares", "Shares")}
              {header(null, "Avg. cost")}
              {header(null, "Current price")}
              {header("value", "Value (NOK)")}
              {header("pl", "Unrealized P/L")}
              {header(null, "AI view")}
            </tr>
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
                    ? view.scope === "family" ? "No investments yet. Add transactions from Darius’s or Rona’s portfolio." : "No investments yet. Use “Add transaction” to record the first trade."
                    : filter === "Inactive" ? "No closed positions." : "No companies match this filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
