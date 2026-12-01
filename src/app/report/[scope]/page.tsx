import { notFound } from "next/navigation";
import { StaticLineChart } from "@/components/charts/StaticLineChart";
import { AutoPrint } from "@/components/AutoPrint";
import { getDb } from "@/lib/db/client";
import { buildDashboard, loadLedger, transactionViews } from "@/lib/services/dashboard-data";
import { chartSeries } from "@/lib/finance/history";
import { actionBadgeClass, fmtDate, fmtDateTime, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL, splitLabel } from "@/lib/format";
import { scopeSchema } from "@/lib/validation";
import { reportCss } from "./report-css";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const flag = (sp: SP, k: string) => sp[k] === "1";

export default async function ReportPage({ params, searchParams }: { params: Promise<{ scope: string }>; searchParams: Promise<SP> }) {
  const parsed = scopeSchema.safeParse((await params).scope);
  if (!parsed.success) notFound();
  const scope = parsed.data;
  const sp = await searchParams;
  const opts = { transactions: flag(sp, "transactions"), realized: flag(sp, "realized"), sources: flag(sp, "sources"), hideAmounts: flag(sp, "hideAmounts"), autoprint: flag(sp, "autoprint") };

  const db = getDb();
  const now = new Date();
  const snap = loadLedger(db);
  const accountParam = typeof sp.account === "string" ? sp.account : null;
  const v = buildDashboard(db, scope, now, snap, accountParam);
  const txs = opts.transactions ? transactionViews(db, snap, scope, undefined, v.accountId) : [];
  const c = v.cash;
  const t = v.totals;
  const m = v.metrics;
  const H = (s: string) => (opts.hideAmounts ? "•••" : s);
  const active = v.positions.filter((p) => p.active);
  const closed = v.positions.filter((p) => !p.active);
  const a = v.briefing.analysis;
  const upcoming = v.events.filter((e) => !e.isPast);
  // Same series as the dashboard chart: last 12 months, only days on which every holding is valued.
  const series = chartSeries(v.history.points, v.generatedAt.slice(0, 10), 366);
  const chartPoints = series.points.map((p) => ({ date: p.date, value: p.valueNok }));
  const allocMax = Math.max(...v.allocation.slices.map((s) => Number(s.pct)), 0);
  const hasAiView = active.some((p) => p.recommendation);
  const pricesDay = m.latestQuoteAt ? fmtDate(m.latestQuoteAt) : null;
  const ownerName = scope === "family" ? "Family" : scope === "darius" ? "Darius" : "Rona";
  const realizedRows = [...active, ...closed].filter((p) => Number(p.realizedNok) !== 0 || !p.active);
  const txRows: ({ kind: "year"; year: string } | { kind: "tx"; t: (typeof txs)[number] })[] = [];
  for (const t of txs) {
    const year = t.executedAt.slice(0, 4);
    if (txRows.length === 0 || (txRows.at(-1)!.kind === "tx" && (txRows.at(-1) as { t: (typeof txs)[number] }).t.executedAt.slice(0, 4) !== year)) txRows.push({ kind: "year", year });
    txRows.push({ kind: "tx", t });
  }
  const txCols = scope === "family" ? 9 : 8;

  const sourceList = new Map<string, string>();
  if (opts.sources) {
    for (const p of active) if ("sourceUrl" in p.quote && p.quote.sourceUrl) sourceList.set(p.quote.sourceUrl, `${p.instrument.ticker} quote · ${p.quote.provider}`);
    for (const n of v.news) sourceList.set(n.url, `${n.publisher}: ${n.title}`);
    for (const e of upcoming) sourceList.set(e.sourceUrl, `${e.ticker ?? "Macro"} event: ${e.title}`);
    for (const s of a?.sources ?? []) sourceList.set(s.url, `${s.publisher ?? "Source"}: ${s.title ?? s.url}`);
  }
  const txTypes = new Set(snap.ledger.filter((x) => v.accounts.some((a) => a.id === x.accountId)).map((x) => x.type));
  const handled = [
    txTypes.has("SPLIT") && "splits and reverse splits",
    (txTypes.has("CONVERT_IN") || txTypes.has("CONVERT_OUT")) && "share exchanges in mergers",
    txTypes.has("CASH_DISTRIBUTION") && "cash distributions",
    txTypes.has("CASH_IN_LIEU") && "fractional-share payouts",
    txTypes.has("BANKRUPTCY") && "bankruptcy write-offs",
  ].filter(Boolean);
  const limitations = [
    "Values use the latest imported quotes and FX rates; they are not live prices.",
    "Cost basis uses the moving weighted-average method incl. fees at execution FX. This is not necessarily the Norwegian tax cost basis; no tax is calculated.",
    ...(handled.length ? [`Corporate actions processed: ${handled.join(", ")}.`] : []),
    c.trackedFrom
      ? `Cash is tracked from a verified opening balance on ${fmtDate(c.trackedFrom)}${c.untrackedAccounts.length ? `, except ${c.untrackedAccounts.join(", ")} (cash unknown, not counted as zero)` : ""}. Earlier trades count for holdings and cost but not for cash.`
      : "Cash is not tracked for these accounts (no opening balance), so total value covers securities only.",
    "Combined P/L is realized + unrealized P/L on shares. Ordinary dividends and interest are listed with the cash and are not included; this is not a time-weighted or lifetime return.",
    "The value chart shows the market value of the shares (buys and sells change it), not total value or investment return.",
    ...c.warnings,
    ...(m.unpricedTickers.length ? [`Partial valuation: ${m.unpricedTickers.join(", ")} lack a valid quote or FX rate and are excluded from value and allocation.`] : []),
    ...(m.staleTickers.length ? [`Stale data: ${m.staleTickers.join(", ")}.`] : []),
    ...(a?.stale ? [`The investment briefing is stale: ${a.staleReasons.join(" ")}`] : []),
  ];

  return (
    <div className="report">
      <style dangerouslySetInnerHTML={{ __html: reportCss }} />
      {opts.autoprint && <AutoPrint />}
      <header className="r-head">
        <div className="r-brand"><b>FamilyFolio</b> · Private investment workspace</div>
        <h1>{ownerName} — portfolio report</h1>
        <p className="r-meta-line">
          <span>Generated {fmtDateTime(v.generatedAt)}</span>
          <span>Prices as of {m.latestQuoteAt ? fmtDateTime(m.latestQuoteAt) : "—"}</span>
          <span>Base currency NOK</span>
          <span>{v.accountName ? `Account: ${v.accountName}` : `Accounts: ${v.accounts.length ? v.accounts.map((a) => a.name).join(", ") : "none"}`}</span>
          <span>{m.pricedCount} of {m.activeCount} holdings priced</span>
          {opts.hideAmounts && <span>Amounts hidden</span>}
        </p>
      </header>

      <section className="r-metrics">
        <div><small>Total value</small><b>{t.totalNok !== null ? H(nok(t.totalNok)) : "—"}</b><span>{t.totalNok === null ? "Cash not tracked" : t.complete ? "Securities + cash + pending" : "Partial (see limitations)"}</span></div>
        <div><small>Securities value</small><b>{m.pricedCount ? H(nok(m.valueNok)) : "—"}</b><span>{m.unpricedTickers.length ? `${m.unpricedTickers.length} holdings without price` : "All holdings priced"}</span></div>
        <div><small>Cash (settled)</small><b>{c.settledNok !== null ? H(nok(c.settledNok)) : "—"}</b><span>{c.trackedFrom ? `Tracked since ${fmtDate(c.trackedFrom)}` : "Not tracked"}</span></div>
        <div><small>Pending settlements</small><b>{c.pendingNok !== null ? H(nok(c.pendingNok, { signed: true })) : "—"}</b><span>{c.pending.length ? `${c.pending.length} item(s) settling by ${fmtDate(c.pending.at(-1)!.valueDate)}` : "Nothing pending"}</span></div>
        <div><small>Open cost basis</small><b>{H(nok(m.openCostNok))}</b><span>Weighted average incl. fees</span></div>
        <div><small>Unrealized return</small><b className={gainClass(m.unrealizedNok)}>{m.pricedCount ? H(nok(m.unrealizedNok, { signed: true })) : "—"}</b><span className={gainClass(m.unrealizedNok)}>{pct(m.unrealizedPct, { signed: true })}</span></div>
        <div><small>Realized P/L</small><b className={gainClass(m.realizedNok)}>{H(nok(m.realizedNok, { signed: true }))}</b><span>{m.activeCount} active companies</span></div>
        <div><small>Combined P/L</small><b className={gainClass(m.totalReturnNok)}>{m.pricedCount ? H(nok(m.totalReturnNok, { signed: true })) : "—"}</b><span>Realized + unrealized</span></div>
      </section>

      {v.accounts.length > 0 && (
        <section className="r-card r-keep">
          <h2>Accounts</h2>
          <table className="r-table r-compact">
            <thead><tr><th>Account</th><th className="num">Securities</th><th className="num">Cash</th><th className="num">Pending</th><th className="num">Total</th></tr></thead>
            <tbody>
              {v.accounts.map((a) => (
                <tr key={a.id}>
                  <td><b>{a.name}</b><span className="r-sub">{a.ownerName}{a.cashTrackedFrom ? ` · cash since ${fmtDate(a.cashTrackedFrom)}` : " · cash not tracked"}</span></td>
                  <td className="num">{H(nok(a.securitiesNok))}{!a.securitiesComplete && " (partial)"}</td>
                  <td className="num">{a.cashTracked ? H(nok(a.settledCashNok)) : "—"}</td>
                  <td className="num">{a.cashTracked && Number(a.pendingCashNok) ? H(nok(a.pendingCashNok, { signed: true })) : "—"}</td>
                  <td className="num"><b>{a.totalNok !== null ? H(nok(a.totalNok)) : "—"}</b></td>
                </tr>
              ))}
              {v.accounts.length > 1 && (
                <tr className="total"><td>Total</td><td className="num">{H(nok(t.securitiesNok))}</td><td className="num">{c.settledNok !== null ? H(nok(c.settledNok)) : "—"}</td><td className="num">{Number(c.pendingNok) ? H(nok(c.pendingNok, { signed: true })) : "—"}</td><td className="num">{t.totalNok !== null ? H(nok(t.totalNok)) : "—"}</td></tr>
              )}
            </tbody>
          </table>
          {c.breakdown && (
            <p className="r-caption">
              Since {fmtDate(c.trackedFrom)}: {[
                ["dividends", c.breakdown.dividendsNok], ["cash distributions", c.breakdown.distributionsNok], ["interest", c.breakdown.interestNok], ["fees", c.breakdown.feesNok],
                ["tax paid", c.breakdown.taxNok], ["deposits", c.breakdown.depositsNok], ["withdrawals", c.breakdown.withdrawalsNok], ["transfers in", c.breakdown.transfersInNok],
                ["transfers out", c.breakdown.transfersOutNok], ["corrections", c.breakdown.adjustmentsNok], ["unclassified", c.breakdown.unclassifiedNok],
              ].filter(([, x]) => Number(x) !== 0).map(([l, x]) => `${l} ${H(nok(x, { signed: true }))}`).join(" · ")}.
            </p>
          )}
        </section>
      )}

      <section className="r-card r-keep">
        <h2>Securities value</h2>
        {chartPoints.length >= 2 ? (
          opts.hideAmounts ? <StaticLineChart points={chartPoints} height={190} formatValue={() => ""} /> : <StaticLineChart points={chartPoints} height={190} />
        ) : (
          <p className="muted">No fully priced days in the last 12 months.</p>
        )}
        <p className="r-caption">Last 12 months · market value on days with a price for every holding · NOK · buys and sells change value (not investment return).{series.carried.length ? ` ${series.carried.join(", ")} (under 0.5 % of value) at last known price.` : ""}</p>
      </section>

      <section className="r-card r-keep r-alloc">
        <h2>Allocation</h2>
        {v.allocation.slices.length ? (
          <ul className="r-alloc-list">
            {v.allocation.slices.map((s) => (
              <li key={s.instrumentId}>
                <b className="r-alloc-ticker">{s.ticker}</b>
                <span className="r-alloc-bar"><span style={{ width: `${allocMax > 0 ? (Number(s.pct) / allocMax) * 100 : 0}%` }} /></span>
                <b className="r-alloc-pct">{pct(s.pct, { digits: 3 })}</b>
                <span className="muted r-alloc-nok">{H(nok(s.valueNok))}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{m.activeCount ? "No prices available." : "No active investments."}</p>
        )}
        {!v.allocation.complete && <p className="r-caption">Not included (no price/FX): {v.allocation.missingTickers.join(", ")}.</p>}
      </section>

      <section className="r-card r-keep">
        <h2>Investment briefing</h2>
        {a ? (
          <>
            {a.stale && <p className="r-note">⚠ Stale: {a.staleReasons.join(" ")}</p>}
            <div className="r-cols">
              <div><span className={actionBadgeClass(a.body.action)}>{a.body.action}</span><p>{a.body.summary}</p></div>
              <div><h3>Largest exposure</h3><p>{v.briefing.largestExposure ? `${v.briefing.largestExposure.name} · ${pct(v.briefing.largestExposure.pct, { digits: 1 })}` : "—"}{a.body.largestExposureNote ? ` · ${a.body.largestExposureNote}` : ""}</p></div>
              <div><h3>Next action</h3><p>{a.body.nextAction}</p></div>
            </div>
            <div className="r-details">
              {a.body.facts.length > 0 && <div><h3>Evidence</h3><ul>{a.body.facts.map((f, i) => <li key={i}>{f.statement} {f.sourceIds.map((id) => { const s = a.sources.find((x) => x.key === id); return s ? <a key={id} href={s.url}>[{s.publisher ?? "source"}]</a> : null; })}</li>)}</ul></div>}
              {a.body.risks.length > 0 && <div><h3>Risks</h3><ul>{a.body.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
              {a.body.counterarguments.length > 0 && <div><h3>Counterarguments</h3><ul>{a.body.counterarguments.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
              {a.body.alternatives.length > 0 && <div><h3>Alternatives</h3><ul>{a.body.alternatives.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
              {a.body.invalidationConditions.length > 0 && <div><h3>Invalidation conditions</h3><ul>{a.body.invalidationConditions.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
              {a.body.dataLimitations.length > 0 && <div><h3>Data limitations</h3><ul>{a.body.dataLimitations.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            </div>
            <p className="r-caption">As of {fmtDateTime(a.asOf)} · horizon {a.horizon} · next review {fmtDate(a.body.nextReviewDate)} · {a.agent}{a.model ? ` (${a.model})` : ""} · decision support only</p>
          </>
        ) : (
          <p className="muted">No analysis has been imported for this portfolio. No recommendation is made.</p>
        )}
      </section>

      <section className="r-row">
        <div className="r-card r-keep">
          <h2>Related news</h2>
          {v.news.length ? v.news.map((n) => (
            <div className="r-item" key={n.id}>
              <small>{n.tickers.join(", ") || n.topic || "Macro"} · {n.publisher} · {fmtDate(n.publishedAt)}{n.classification !== "fact" ? ` · ${n.classification.toUpperCase()}` : ""}</small>
              <h3><a href={n.url}>{n.title}</a></h3>
              <p>{n.summary}</p>
            </div>
          )) : <p className="muted">No news imported.</p>}
        </div>
        <div className="r-card r-keep">
          <h2>Upcoming events</h2>
          {upcoming.length ? upcoming.map((e) => (
            <div className="r-item" key={e.id}>
              <small>{e.ticker ?? "Macro"} · {e.type} · {e.status.toUpperCase()}</small>
              <h3>{e.title}</h3>
              <p>{fmtDate(e.date)}{e.time ? ` ${e.time}` : ""}{e.timezone ? ` ${e.timezone}` : ""} · <a href={e.sourceUrl}>source</a></p>
            </div>
          )) : <p className="muted">No upcoming events imported.</p>}
        </div>
      </section>

      <section className="r-section r-break">
        <h2>Portfolio <small>{active.length} active holdings</small></h2>
        <table className="r-table">
          <thead>
            <tr><th>Company</th><th className="num">Shares</th><th className="num">Avg. cost</th><th className="num">Price</th><th className="num">Value (NOK)</th><th className="num">Unrealized P/L</th><th className="num">%</th>{hasAiView && <th>AI view</th>}</tr>
          </thead>
          <tbody>
            {active.map((p) => {
              const q = p.quote;
              const note = "price" in q && (q.status !== "closed" || fmtDate(q.marketTimestamp) !== pricesDay) ? `${QUOTE_STATUS_LABEL[q.status]} · ${fmtDate(q.marketTimestamp)}` : null;
              return (
                <tr key={p.instrument.id}>
                  <td><b>{p.instrument.ticker}</b><span className="r-sub">{p.instrument.name}</span></td>
                  <td className="num">{H(qty(p.quantity))}</td>
                  <td className="num">{money(p.avgCostNative, p.instrument.currency)}</td>
                  <td className="num">{"price" in q ? <>{money(q.price, q.currency)}{note && <span className="r-sub">{note}</span>}</> : <span className="muted">No quote</span>}</td>
                  <td className="num">{p.valueNok !== null ? H(nok(p.valueNok)) : "—"}</td>
                  <td className={`num ${gainClass(p.unrealizedNok)}`}>{p.unrealizedNok !== null ? H(nok(p.unrealizedNok, { signed: true })) : "—"}</td>
                  <td className={`num ${gainClass(p.unrealizedNok)}`}>{p.unrealizedNok !== null ? pct(p.unrealizedPct, { signed: true }) : "—"}</td>
                  {hasAiView && <td>{p.recommendation ? `${p.recommendation.action}${p.recommendation.stale ? " (stale)" : ""}` : "—"}</td>}
                </tr>
              );
            })}
            {active.length === 0 && <tr><td colSpan={hasAiView ? 8 : 7} className="muted">No active holdings.</td></tr>}
            {active.length > 0 && (
              <tr className="total">
                <td colSpan={4}>Total{m.unpricedTickers.length ? " (priced holdings)" : ""}</td>
                <td className="num">{H(nok(m.valueNok))}</td>
                <td className={`num ${gainClass(m.unrealizedNok)}`}>{H(nok(m.unrealizedNok, { signed: true }))}</td>
                <td className={`num ${gainClass(m.unrealizedNok)}`}>{pct(m.unrealizedPct, { signed: true })}</td>
                {hasAiView && <td />}
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {opts.realized && (
        <section className="r-section r-break">
          <h2>Realized P/L <small>sold and written-off shares, at execution FX</small></h2>
          <table className="r-table">
            <thead><tr><th>Company</th><th>Status</th><th className="num">Realized P/L (NOK)</th></tr></thead>
            <tbody>
              {realizedRows.map((p) => (
                <tr key={p.instrument.id}><td><b>{p.instrument.ticker}</b><span className="r-sub">{p.instrument.name}</span></td><td>{p.active ? "Still held" : p.bankruptAt ? <span className="r-sell">Bankrupt {fmtDate(p.bankruptAt)}</span> : p.convertedAt ? <span className="muted">Converted {fmtDate(p.convertedAt)}</span> : <span className="muted">Closed</span>}</td><td className={`num ${gainClass(p.realizedNok)}`}>{H(nok(p.realizedNok, { signed: true }))}</td></tr>
              ))}
              <tr className="total"><td colSpan={2}>Total realized</td><td className={`num ${gainClass(m.realizedNok)}`}>{H(nok(m.realizedNok, { signed: true }))}</td></tr>
            </tbody>
          </table>
        </section>
      )}

      {opts.transactions && (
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
                    <><td className="num">{H(qty(r.t.quantity))} <span className="muted">fraction</span></td><td className="num">{Number(r.t.price) === 0 ? <span className="muted">cash not recorded</span> : money(r.t.price, r.t.currency)}</td><td className="num">—</td><td className="num">{r.t.fxSource === "base" ? "—" : r.t.fxRate}</td></>
                  ) : r.t.type === "BANKRUPTCY" || r.t.type === "CONVERT_OUT" ? (
                    <><td className="num">{H(qty(r.t.quantity))} <span className="muted">{r.t.type === "BANKRUPTCY" ? "written off" : "exchanged"}</span></td><td className="num">—</td><td className="num">—</td><td className="num">—</td></>
                  ) : (
                    <><td className="num">{H(qty(r.t.quantity))}</td><td className="num">{money(r.t.price, r.t.currency)}</td><td className="num">{H(money(r.t.feeAmount, r.t.feeCurrency))}</td><td className="num">{r.t.fxSource === "base" ? "—" : r.t.fxRate}{r.t.fxSource === "estimated" && <span className="muted"> est.</span>}</td></>
                  )}
                </tr>
              ))}
              {txs.length === 0 && <tr><td colSpan={txCols} className="muted">No transactions.</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {opts.transactions && c.flows.length > 0 && (
        <section className="r-section r-break">
          <h2>Cash movements <small>{c.flows.length} movements since {fmtDate(c.trackedFrom)}, newest first</small></h2>
          <table className="r-table r-compact">
            <thead><tr><th>Date</th>{v.accounts.length > 1 && <th>Account</th>}<th>Movement</th><th>Value date</th><th className="num">Amount (NOK)</th></tr></thead>
            <tbody>
              {c.flows.map((f) => (
                <tr key={`${f.id}-${f.accountId}`}>
                  <td>{fmtDate(f.bookedDate)}</td>{v.accounts.length > 1 && <td>{f.accountName}</td>}
                  <td>{f.label}{f.internal ? " · between own accounts" : ""}{f.pending ? " · pending" : ""}</td>
                  <td>{fmtDate(f.valueDate)}{f.estimatedDate ? " (est.)" : ""}</td>
                  <td className={`num ${gainClass(f.amountNok)}`}>{H(nok(f.amountNok, { signed: true }))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="r-section r-notes">
        <h2>Coverage and limitations</h2>
        <ul>{limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
      </section>

      {opts.sources && sourceList.size > 0 && (
        <section className="r-section r-notes">
          <h2>Sources</h2>
          <ol className="r-sources">
            {[...sourceList].map(([url, label]) => <li key={url}>{label} — <a href={url}>{url}</a></li>)}
          </ol>
        </section>
      )}
    </div>
  );
}
