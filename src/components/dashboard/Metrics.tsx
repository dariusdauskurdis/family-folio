import type { DashboardView } from "@/lib/services/dashboard-data";
import { fmtDateTime, gainClass, nok } from "@/lib/format";

/** Two headline figures: what the shares are worth now, and what the whole investment history has earned. */
export function Metrics({ view }: { view: DashboardView }) {
  const m = view.metrics;
  const partial = m.unpricedTickers.length > 0;
  const noPrices = m.activeCount > 0 && m.pricedCount === 0;
  const valueSub = m.activeCount === 0
    ? "No shares held right now"
    : noPrices
      ? `No prices imported for ${m.activeCount} holding${m.activeCount > 1 ? "s" : ""}`
      : partial
        ? `Partial: ${m.unpricedTickers.join(", ")} not priced`
        : m.staleTickers.length
          ? `Includes stale prices: ${m.staleTickers.join(", ")}`
          : `Market value of your shares · prices as of ${fmtDateTime(m.latestQuoteAt)}`;
  const earned = noPrices ? null : m.totalReturnNok;
  const cards: { label: string; value: string; sub: string; cls?: string; warn?: boolean; title: string; testId: string }[] = [
    {
      label: "Value in stocks",
      value: noPrices ? "—" : nok(m.valueNok),
      sub: valueSub,
      warn: partial || m.staleTickers.length > 0,
      title: "What the shares you hold now are worth at the latest imported prices, in NOK. Cash on the accounts is not included.",
      testId: "metric-value",
    },
    {
      label: "Earned in total",
      value: earned === null ? "—" : nok(earned, { signed: true }),
      sub: earned === null
        ? "Not available without prices"
        : `Sold ${nok(m.realizedNok, { signed: true })} · still held ${nok(m.unrealizedNok, { signed: true })}${partial ? " (priced holdings only)" : ""}`,
      cls: earned === null ? "" : gainClass(earned),
      warn: partial,
      title: "Whole investment history: profit or loss already taken on sales, cash distributions and write-offs, plus the gain or loss on the shares you still hold. Ordinary dividends and interest are not included.",
      testId: "metric-earned",
    },
  ];
  return (
    <section className="grid metrics" aria-label="Portfolio summary">
      {cards.map((c) => (
        <div className="card metric" key={c.label} data-testid={c.testId} title={c.title}>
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
