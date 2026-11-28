import type { DashboardView } from "@/lib/services/dashboard-data";
import { nok, pct } from "@/lib/format";

export function AllocationCard({ view }: { view: DashboardView }) {
  const a = view.allocation;
  const active = view.metrics.activeCount;
  const max = Math.max(...a.slices.map((s) => Number(s.pct)), 0);
  return (
    <div className="card" data-testid="allocation">
      <div className="heading">
        <h2>Allocation</h2>
        {active > 0 && <span className="muted alloc-count">{active} compan{active > 1 ? "ies" : "y"}</span>}
      </div>
      {active === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>No active investments.</p>
      ) : a.slices.length === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>
          {active} active compan{active > 1 ? "ies" : "y"}, but no current prices are available, so allocation cannot be calculated.
        </p>
      ) : (
        <>
          <ul className="alloc-list" aria-label="Allocation by company (share of known active market value)">
            {a.slices.map((s) => (
              <li className="legend-row" key={s.instrumentId} title={s.name}>
                <span className="alloc-ticker">{s.ticker}</span>
                <span className="alloc-bar" aria-hidden="true">
                  <span style={{ width: `${max > 0 ? (Number(s.pct) / max) * 100 : 0}%` }} />
                </span>
                <b className="alloc-pct">{pct(s.pct, { digits: 3 })}</b>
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
