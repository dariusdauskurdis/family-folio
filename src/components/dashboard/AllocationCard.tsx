import type { DashboardView } from "@/lib/services/dashboard-data";
import { AllocationLegend, Donut } from "@/components/charts/Donut";
import { nok, pct } from "@/lib/format";

export function AllocationCard({ view }: { view: DashboardView }) {
  const a = view.allocation;
  const active = view.metrics.activeCount;
  return (
    <div className="card" data-testid="allocation">
      <div className="heading">
        <h2>Allocation</h2>
      </div>
      {active === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>No active investments.</p>
      ) : a.slices.length === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>
          {active} active compan{active > 1 ? "ies" : "y"}, but no current prices are available, so allocation cannot be calculated.
        </p>
      ) : (
        <>
          <div className="donut-layout">
            <Donut slices={a.slices} centerValue={active} />
            <AllocationLegend slices={a.slices} />
          </div>
          {!a.complete && (
            <p className="notice notice-inline" role="note">
              ⚠ Partial allocation: {a.missingTickers.join(", ")} {a.missingTickers.length > 1 ? "have" : "has"} no valid price or FX rate and {a.missingTickers.length > 1 ? "are" : "is"} excluded.
              Percentages are of known market value ({nok(a.totalKnownNok)}).
            </p>
          )}
          <div className="sr-only"><table>
            <caption>Allocation by company (share of known active market value)</caption>
            <thead><tr><th>Company</th><th>Share</th><th>Value NOK</th></tr></thead>
            <tbody>
              {a.slices.map((s) => (
                <tr key={s.instrumentId}><td>{s.ticker} {s.name}</td><td>{pct(s.pct, { digits: 1 })}</td><td>{nok(s.valueNok)}</td></tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}
    </div>
  );
}
