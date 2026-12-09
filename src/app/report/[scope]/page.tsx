import { notFound } from "next/navigation";
import { AutoPrint } from "@/components/AutoPrint";
import { getDb } from "@/lib/db/client";
import { buildDashboard, loadLedger, transactionViews } from "@/lib/services/dashboard-data";
import { fmtDate, fmtDateTime, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL, splitLabel } from "@/lib/format";
import { scopeSchema } from "@/lib/validation";
import { calendarSpan, osloDay, type Span } from "@/lib/duration";
import { reportCss } from "./report-css";

/** "5 years 1 month 2 weeks 3 days"; zero parts are skipped. */
function spanText(s: Span): string {
  const parts = ([["years", "year"], ["months", "month"], ["weeks", "week"], ["days", "day"]] as const)
    .filter(([k]) => s[k] > 0)
    .map(([k, one]) => `${s[k]} ${s[k] === 1 ? one : `${one}s`}`);
  return parts.length ? parts.join(" ") : "Today";
}

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

export default async function ReportPage({ params, searchParams }: { params: Promise<{ scope: string }>; searchParams: Promise<SP> }) {
  const parsed = scopeSchema.safeParse((await params).scope);
  if (!parsed.success) notFound();
  const scope = parsed.data;
  const sp = await searchParams;
  const autoprint = sp.autoprint === "1";

  const db = getDb();
  const now = new Date();
  const snap = loadLedger(db);
  const accountParam = typeof sp.account === "string" ? sp.account : null;
  const v = buildDashboard(db, scope, now, snap, accountParam);
  const txs = transactionViews(db, snap, scope, undefined, v.accountId);
  const span = v.firstTradeDate ? calendarSpan(v.firstTradeDate, osloDay(v.generatedAt)) : null;
  const m = v.metrics;
  const active = v.positions.filter((p) => p.active);
  const allocPct = new Map(v.allocation.slices.map((s) => [s.instrumentId, s.pct]));
  const pricesDay = m.latestQuoteAt ? fmtDate(m.latestQuoteAt) : null;
  const ownerName = scope === "family" ? "Family" : scope === "darius" ? "Darius" : "Rona";
  const noPrices = m.activeCount > 0 && m.pricedCount === 0;
  const txRows: ({ kind: "year"; year: string } | { kind: "tx"; t: (typeof txs)[number] })[] = [];
  for (const t of txs) {
    const year = t.executedAt.slice(0, 4);
    if (txRows.length === 0 || (txRows.at(-1)!.kind === "tx" && (txRows.at(-1) as { t: (typeof txs)[number] }).t.executedAt.slice(0, 4) !== year)) txRows.push({ kind: "year", year });
    txRows.push({ kind: "tx", t });
  }
  const txCols = scope === "family" ? 9 : 8;


  return (
    <div className="report">
      <style dangerouslySetInnerHTML={{ __html: reportCss }} />
      {autoprint && <AutoPrint />}
      <header className="r-head">
        <div className="r-brand"><b>FamilyFolio</b> · Private investment workspace</div>
        <h1>{ownerName} — portfolio report</h1>
        <p className="r-meta-line">
          <span>Generated {fmtDateTime(v.generatedAt)}</span>
          <span>Prices as of {m.latestQuoteAt ? fmtDateTime(m.latestQuoteAt) : "—"}</span>
          <span>Base currency NOK</span>
          <span>{v.accountName ? `Account: ${v.accountName}` : `Accounts: ${v.accounts.length ? v.accounts.map((a) => a.name).join(", ") : "none"}`}</span>
          <span>{m.pricedCount} of {m.activeCount} holdings priced</span>
        </p>
      </header>

      <section className="r-metrics">
        <div><small>Value in stocks</small><b>{noPrices ? "—" : nok(m.valueNok)}</b><span>{m.unpricedTickers.length ? `Partial: ${m.unpricedTickers.join(", ")} not priced` : "Market value of your shares · cash not included"}</span></div>
        <div><small>Earned in total</small><b className={gainClass(m.totalReturnNok)}>{m.pricedCount ? nok(m.totalReturnNok, { signed: true }) : "—"}</b><span>Sold {nok(m.realizedNok, { signed: true })} · still held {m.pricedCount ? nok(m.unrealizedNok, { signed: true }) : "—"}</span></div>
        <div><small>Investing for</small><b>{span ? spanText(span) : "—"}</b><span>{v.firstTradeDate ? `Since the first trade on ${fmtDate(v.firstTradeDate)}` : "No trades yet"}</span></div>
      </section>

      <section className="r-section">
        <h2>Portfolio <small>{active.length} active holdings</small></h2>
        <table className="r-table">
          <thead>
            <tr><th>Company</th><th className="num">Shares</th><th className="num">Avg. cost</th><th className="num">Price</th><th className="num">Value (NOK)</th><th className="num">Allocation</th></tr>
          </thead>
          <tbody>
            {active.map((p) => {
              const q = p.quote;
              const note = "price" in q && (q.status !== "closed" || fmtDate(q.marketTimestamp) !== pricesDay) ? `${QUOTE_STATUS_LABEL[q.status]} · ${fmtDate(q.marketTimestamp)}` : null;
              return (
                <tr key={p.instrument.id}>
                  <td><b>{p.instrument.ticker}</b><span className="r-sub">{p.instrument.name}</span></td>
                  <td className="num">{qty(p.quantity)}</td>
                  <td className="num">{money(p.avgCostNative, p.instrument.currency)}</td>
                  <td className="num">{"price" in q ? <>{money(q.price, q.currency)}{note && <span className="r-sub">{note}</span>}</> : <span className="muted">No quote</span>}</td>
                  <td className="num">{p.valueNok !== null ? nok(p.valueNok) : "—"}</td>
                  <td className="num">{allocPct.has(p.instrument.id) ? pct(allocPct.get(p.instrument.id), { digits: 3 }) : "—"}</td>
                </tr>
              );
            })}
            {active.length === 0 && <tr><td colSpan={6} className="muted">No active holdings.</td></tr>}
            {active.length > 0 && (
              <tr className="total">
                <td colSpan={4}>Total{m.unpricedTickers.length ? " (priced holdings)" : ""}</td>
                <td className="num">{nok(m.valueNok)}</td>
                <td className="num">{v.allocation.slices.length ? "100%" : "—"}</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="r-section r-break">
          <h2>Transaction history <small>{txs.length} transactions, newest first</small></h2>
          <table className="r-table r-compact">
            <thead><tr><th>Date</th>{scope === "family" && <th>Owner</th>}<th>Account</th><th>Company</th><th>Type</th><th className="num">Shares</th><th className="num">Price</th><th className="num">Fee</th><th className="num">FX (NOK)</th></tr></thead>
            <tbody>
              {txRows.map((r) => r.kind === "year" ? (
                <tr key={`y${r.year}`} className="r-year"><td colSpan={txCols}>{r.year}</td></tr>
              ) : (
                <tr key={r.t.id}>
                  <td>{fmtDate(r.t.executedAt)}</td>{scope === "family" && <td>{r.t.ownerName}</td>}<td>{r.t.accountName}</td><td><b>{r.t.ticker}</b></td>
                  <td><span className={r.t.type === "BUY" ? "r-buy" : r.t.type === "SELL" || r.t.type === "BANKRUPTCY" || r.t.type === "CASH_IN_LIEU" || r.t.type === "CASH_DISTRIBUTION" ? "r-sell" : "muted"}>{r.t.type === "CASH_IN_LIEU" ? "FRACTION PAID" : r.t.type === "CASH_DISTRIBUTION" ? "CASH PAID" : r.t.type}</span></td>
                  {r.t.type === "SPLIT" ? (
                    <><td className="num">{splitLabel(r.t)}</td><td className="num">—</td><td className="num">—</td><td className="num">—</td></>
                  ) : r.t.type === "CASH_IN_LIEU" ? (
                    <><td className="num">{qty(r.t.quantity)} <span className="muted">fraction</span></td><td className="num">{Number(r.t.price) === 0 ? <span className="muted">cash not recorded</span> : money(r.t.price, r.t.currency)}</td><td className="num">—</td><td className="num">{r.t.fxSource === "base" ? "—" : r.t.fxRate}</td></>
                  ) : r.t.type === "BANKRUPTCY" || r.t.type === "CONVERT_OUT" ? (
                    <><td className="num">{qty(r.t.quantity)} <span className="muted">{r.t.type === "BANKRUPTCY" ? "written off" : "exchanged"}</span></td><td className="num">—</td><td className="num">—</td><td className="num">—</td></>
                  ) : (
                    <><td className="num">{qty(r.t.quantity)}</td><td className="num">{money(r.t.price, r.t.currency)}</td><td className="num">{money(r.t.feeAmount, r.t.feeCurrency)}</td><td className="num">{r.t.fxSource === "base" ? "—" : r.t.fxRate}{r.t.fxSource === "estimated" && <span className="muted"> est.</span>}</td></>
                  )}
                </tr>
              ))}
              {txs.length === 0 && <tr><td colSpan={txCols} className="muted">No transactions.</td></tr>}
            </tbody>
          </table>
        </section>
    </div>
  );
}
