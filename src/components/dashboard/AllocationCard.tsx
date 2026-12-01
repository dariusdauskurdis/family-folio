"use client";

import { useState } from "react";
import type { DashboardView } from "@/lib/services/dashboard-data";
import { nok, pct } from "@/lib/format";

export function AllocationCard({ view }: { view: DashboardView }) {
  const a = view.allocation;
  const active = view.metrics.activeCount;
  const [mode, setMode] = useState<"securities" | "total">("securities");
  // "Including cash" only when cash is known for every selected account; unknown cash is never zero.
  const withCash = mode === "total" && a.cash !== null;
  const share = (s: (typeof a.slices)[number]) => (withCash ? s.pctWithCash! : s.pct);
  const max = Math.max(...a.slices.map((s) => Number(share(s))), withCash ? Number(a.cash!.pct) : 0, 0);
  return (
    <div className="card" data-testid="allocation">
      <div className="heading">
        <h2>Allocation</h2>
        {a.cash !== null && a.slices.length > 0 ? (
          <div className="ranges" role="group" aria-label="Allocation base">
            <button type="button" className={mode === "securities" ? "active" : ""} aria-pressed={mode === "securities"} onClick={() => setMode("securities")} title="Share of the shares' market value">Securities</button>
            <button type="button" className={mode === "total" ? "active" : ""} aria-pressed={mode === "total"} onClick={() => setMode("total")} title="Share of securities + cash (incl. pending settlements)" data-testid="alloc-with-cash">Incl. cash</button>
          </div>
        ) : active > 0 && <span className="muted alloc-count">{active} compan{active > 1 ? "ies" : "y"}</span>}
      </div>
      {active === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>No active investments.</p>
      ) : a.slices.length === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>
          {active} active compan{active > 1 ? "ies" : "y"}, but no current prices are available, so allocation cannot be calculated.
        </p>
      ) : (
        <>
          <ul className="alloc-list" aria-label={withCash ? "Allocation by company and cash (share of securities + cash)" : "Allocation by company (share of known active market value)"}>
            {withCash && (
              <li className="legend-row" key="cash" title="Settled cash + pending settlements">
                <span className="alloc-ticker">Cash</span>
                <span className="alloc-bar" aria-hidden="true"><span style={{ width: `${max > 0 ? (Number(a.cash!.pct) / max) * 100 : 0}%`, background: "#9aa9bb" }} /></span>
                <b className="alloc-pct">{pct(a.cash!.pct, { digits: 3 })}</b>
                <span className="muted alloc-nok">{nok(a.cash!.valueNok)}</span>
              </li>
            )}
            {a.slices.map((s) => (
              <li className="legend-row" key={s.instrumentId} title={s.name}>
                <span className="alloc-ticker">{s.ticker}</span>
                <span className="alloc-bar" aria-hidden="true">
                  <span style={{ width: `${max > 0 ? (Number(share(s)) / max) * 100 : 0}%` }} />
                </span>
                <b className="alloc-pct">{pct(share(s), { digits: 3 })}</b>
                <span className="muted alloc-nok">{nok(s.valueNok)}</span>
              </li>
            ))}
          </ul>
          {!a.complete && (
            <p className="notice notice-inline" role="note">
              ⚠ Partial allocation: {a.missingTickers.join(", ")} {a.missingTickers.length > 1 ? "have" : "has"} no valid price or FX rate and {a.missingTickers.length > 1 ? "are" : "is"} excluded.
              Percentages are of known market value ({nok(a.totalKnownNok)}).
            </p>
          )}
        </>
      )}
    </div>
  );
}
