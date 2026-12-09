import type { DashboardView } from "@/lib/services/dashboard-data";
import type { ReactNode } from "react";
import { calendarSpan, osloDay, type Span } from "@/lib/duration";
import { fmtDate, fmtDateTime, gainClass, nok } from "@/lib/format";

const UNITS: [keyof Span, string, string][] = [["years", "year", "years"], ["months", "month", "months"], ["weeks", "week", "weeks"], ["days", "day", "days"]];

/** "5 years 1 month 2 weeks 3 days": big numbers with small units; zero parts are skipped. */
function SpanValue({ span }: { span: Span }) {
  const parts = UNITS.filter(([k]) => span[k] > 0);
  if (!parts.length) return <>Today</>;
  return (
    <span className="span-value">
      {parts.map(([k, one, many]) => (
        <span key={k}>{span[k]}<small>{span[k] === 1 ? one : many}</small></span>
      ))}
    </span>
  );
}

/** Headline figures: what the shares are worth now, what the whole history has earned, and for how long. */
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
  const span = view.firstTradeDate ? calendarSpan(view.firstTradeDate, osloDay(view.generatedAt)) : null;
  const cards: { label: string; value: ReactNode; sub: string; cls?: string; warn?: boolean; title: string; testId: string }[] = [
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
    {
      label: "Investing for",
      value: span ? <SpanValue span={span} /> : "—",
      sub: view.firstTradeDate ? `Since the first trade on ${fmtDate(view.firstTradeDate)}` : "No trades yet",
      title: "Time since the first buy in this portfolio (or the selected account), in the Oslo calendar.",
      testId: "metric-since",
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
