import type { DashboardView } from "@/lib/services/dashboard-data";
import { arrow, fmtDateTime, gainClass, nok, pct } from "@/lib/format";

export function Metrics({ view }: { view: DashboardView }) {
  const m = view.metrics;
  const partial = m.unpricedTickers.length > 0;
  const noPrices = m.activeCount > 0 && m.pricedCount === 0;
  const valueSub = m.activeCount === 0
    ? "No active holdings"
    : noPrices
      ? `No prices imported for ${m.activeCount} holding${m.activeCount > 1 ? "s" : ""}`
      : partial
        ? `Partial: ${m.unpricedTickers.join(", ")} not priced`
        : m.staleTickers.length
          ? `Includes stale prices: ${m.staleTickers.join(", ")}`
          : `Prices as of ${fmtDateTime(m.oldestQuoteAt)}`;
  const cards = [
    {
      label: "Portfolio value",
      value: noPrices ? "—" : nok(m.valueNok),
      sub: valueSub,
      warn: partial || m.staleTickers.length > 0,
      testId: "metric-value",
    },
    {
      label: "Open cost basis",
      value: nok(m.openCostNok),
      sub: "Weighted-average cost incl. fees, at execution FX",
      testId: "metric-cost",
    },
    {
      label: "Unrealized return",
      value: noPrices || m.activeCount === 0 ? "—" : nok(m.unrealizedNok, { signed: true }),
      sub: m.unrealizedPct !== null ? `${arrow(m.unrealizedNok)}${pct(m.unrealizedPct, { signed: true })}${partial ? " · priced holdings only" : ""}` : "Not available",
      cls: noPrices ? "" : gainClass(m.unrealizedNok),
      testId: "metric-unrealized",
    },
    {
      label: "Companies",
      value: String(m.activeCount),
      sub: `Active holdings · realized P/L ${nok(m.realizedNok, { signed: true })}`,
      testId: "metric-companies",
    },
  ];
  return (
    <section className="grid metrics" aria-label="Portfolio summary">
      {cards.map((c) => (
        <div className="card metric" key={c.label} data-testid={c.testId}>
          <small>{c.label}</small>
          <strong className={c.cls}>{c.value}</strong>
          <span className={`sub${c.cls ? ` ${c.cls}` : ""}`} style={c.warn ? { color: "#976500" } : undefined}>
            {c.warn ? "⚠ " : ""}
            {c.sub}
          </span>
        </div>
      ))}
    </section>
  );
}
