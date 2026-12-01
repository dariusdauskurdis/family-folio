import type { DashboardView } from "@/lib/services/dashboard-data";
import { arrow, fmtDate, fmtDateTime, gainClass, nok, pct } from "@/lib/format";

export function Metrics({ view }: { view: DashboardView }) {
  const m = view.metrics;
  const t = view.totals;
  const c = view.cash;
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
          : `Prices as of ${fmtDateTime(m.latestQuoteAt)}`;
  const cashUnknown = c.untrackedAccounts.length > 0;
  const totalSub = t.totalNok === null
    ? "Cash not tracked yet, so the total is unknown"
    : cashUnknown
      ? `Partial: cash unknown for ${c.untrackedAccounts.join(", ")}`
      : partial
        ? `Partial: ${m.unpricedTickers.join(", ")} not priced`
        : "Securities + cash + pending settlements";
  const combined = noPrices ? null : m.totalReturnNok;
  const pendingCount = c.pending.length;
  const cards: { label: string; value: string; sub: string; cls?: string; warn?: boolean; title?: string; testId: string }[] = [
    {
      label: "Total value",
      value: t.totalNok === null || noPrices ? "—" : nok(t.totalNok),
      sub: totalSub,
      warn: t.totalNok === null || !t.complete,
      title: "Market value of the shares plus cash on the account(s), including sales and purchases that have not settled yet. A sale moves money from shares to cash, so it does not change this total.",
      testId: "metric-total",
    },
    {
      label: "Securities value",
      value: noPrices ? "—" : nok(m.valueNok),
      sub: valueSub,
      warn: partial || m.staleTickers.length > 0,
      testId: "metric-value",
    },
    {
      label: "Cash",
      value: c.settledNok === null ? "—" : nok(c.settledNok),
      sub: c.settledNok === null
        ? "Not tracked: no opening balance"
        : `Settled${cashUnknown ? ` · unknown for ${c.untrackedAccounts.join(", ")}` : ""} · tracked since ${fmtDate(c.trackedFrom)}`,
      warn: cashUnknown,
      title: "Settled cash on the account(s), from a verified opening balance plus every deposit, withdrawal, transfer, dividend, interest, fee, tax payment and trade since.",
      testId: "metric-cash",
    },
    {
      label: "Pending settlements",
      value: c.pendingNok === null ? "—" : nok(c.pendingNok, { signed: true }),
      sub: c.pendingNok === null ? "Not tracked" : pendingCount ? `${pendingCount} item${pendingCount > 1 ? "s" : ""} settling by ${fmtDate(c.pending.at(-1)!.valueDate)}` : "Nothing pending",
      cls: c.pendingNok ? gainClass(c.pendingNok) : "",
      title: "Trades and payments that are booked but not settled yet: + money on its way in (e.g. a sale), − money on its way out (e.g. a purchase).",
      testId: "metric-pending",
    },
    {
      label: "Open cost basis",
      value: nok(m.openCostNok),
      sub: "Weighted-average cost incl. fees, at execution FX",
      testId: "metric-cost",
    },
    {
      label: "Unrealized P/L",
      value: noPrices || m.activeCount === 0 ? "—" : nok(m.unrealizedNok, { signed: true }),
      sub: m.unrealizedPct !== null ? `${arrow(m.unrealizedNok)}${pct(m.unrealizedPct, { signed: true })}${partial ? " · priced holdings only" : ""}` : "Not available",
      cls: noPrices ? "" : gainClass(m.unrealizedNok),
      testId: "metric-unrealized",
    },
    {
      label: "Realized P/L",
      value: nok(m.realizedNok, { signed: true }),
      sub: "Sales, cash distributions and write-offs",
      cls: gainClass(m.realizedNok),
      title: "Net sale proceeds minus the average cost of the shares sold, plus cash distributions and fractional payouts, minus written-off cost.",
      testId: "metric-realized",
    },
    {
      label: "Combined P/L",
      value: combined === null ? "—" : nok(combined, { signed: true }),
      sub: `Realized + unrealized${partial ? " (priced holdings only)" : ""} · dividends and interest shown under Cash`,
      cls: combined === null ? "" : gainClass(combined),
      warn: partial,
      title: "Realized plus unrealized P/L on shares. Ordinary dividends and interest are not included here; they are listed under Accounts & cash. This is not a complete lifetime return.",
      testId: "metric-total-return",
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
