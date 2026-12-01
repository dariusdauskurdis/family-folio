"use client";

import { useState } from "react";
import type { DashboardView } from "@/lib/services/dashboard-data";
import { fmtDate, gainClass, nok } from "@/lib/format";

const SHOWN = 8;

export function AccountsCard({ view }: { view: DashboardView }) {
  const [all, setAll] = useState(false);
  const c = view.cash;
  const b = c.breakdown;
  const accounts = view.accounts;
  if (accounts.length === 0) return null;
  const many = accounts.length > 1;
  const flows = all ? c.flows : c.flows.slice(0, SHOWN);
  const showAccount = new Set(c.flows.map((f) => f.accountId)).size > 1;
  // Income and costs since tracking began; transfers between the selected accounts cancel out.
  const items = b
    ? ([
        ["Dividends", b.dividendsNok],
        ["Cash distributions", b.distributionsNok],
        ["Interest", b.interestNok],
        ["Fees", b.feesNok],
        ["Tax paid", b.taxNok],
        ["Deposits", b.depositsNok],
        ["Withdrawals", b.withdrawalsNok],
        ["Transfers in", b.transfersInNok],
        ["Transfers out", b.transfersOutNok],
        ["Corrections", b.adjustmentsNok],
        ["Unclassified", b.unclassifiedNok],
      ] as const).filter(([, v]) => Number(v) !== 0)
    : [];

  return (
    <section className="card accounts" data-testid="accounts-card">
      <div className="heading">
        <h2>Accounts &amp; cash</h2>
        {c.trackedFrom && <span className="muted" style={{ fontSize: 12 }}>Cash tracked since {fmtDate(c.trackedFrom)}</span>}
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th>Account</th><th className="num">Securities</th><th className="num">Cash</th><th className="num">Pending</th><th className="num">Total</th></tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} data-testid={`account-${a.name}`}>
                <td><b>{a.name}</b><br /><small className="muted">{a.ownerName}{a.broker ? ` · ${a.broker}` : ""}{a.cashTrackedFrom ? ` · cash since ${fmtDate(a.cashTrackedFrom)}` : ""}</small></td>
                <td className="num">{nok(a.securitiesNok)}{!a.securitiesComplete && <small className="muted"> partial</small>}</td>
                <td className="num">{a.cashTracked ? nok(a.settledCashNok) : <small className="muted">not tracked</small>}</td>
                <td className={`num ${gainClass(a.pendingCashNok)}`}>{a.cashTracked ? (Number(a.pendingCashNok) ? nok(a.pendingCashNok, { signed: true }) : "—") : ""}</td>
                <td className="num"><b>{a.totalNok !== null ? nok(a.totalNok) : "—"}</b></td>
              </tr>
            ))}
            {many && (
              <tr className="total">
                <td><b>Total</b></td>
                <td className="num"><b>{nok(view.totals.securitiesNok)}</b></td>
                <td className="num"><b>{nok(c.settledNok)}</b></td>
                <td className={`num ${gainClass(c.pendingNok)}`}><b>{Number(c.pendingNok) ? nok(c.pendingNok, { signed: true }) : "—"}</b></td>
                <td className="num"><b>{view.totals.totalNok !== null ? nok(view.totals.totalNok) : "—"}</b></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {items.length > 0 && (
        <dl className="cash-summary" aria-label="Cash movements since tracking began">
          {items.map(([label, v]) => (
            <div key={label}><dt>{label}</dt><dd className={label === "Unclassified" ? "" : gainClass(v)}>{nok(v, { signed: true })}</dd></div>
          ))}
        </dl>
      )}
      {c.warnings.map((w) => <p key={w} className="notice notice-inline" role="note">⚠ {w}</p>)}

      {c.flows.length > 0 && (
        <>
          <h3 className="cash-title">Cash movements <small className="muted">newest first · purchases and sales come from the trades</small></h3>
          <div className="table-wrap">
            <table className="data compact" data-testid="cash-flows">
              <thead>
                <tr><th>Date</th>{showAccount && <th>Account</th>}<th>Movement</th><th>Value date</th><th className="num">Amount</th></tr>
              </thead>
              <tbody>
                {flows.map((f) => (
                  <tr key={`${f.id}-${f.accountId}`} title={f.notes ?? undefined}>
                    <td>{fmtDate(f.bookedDate)}</td>
                    {showAccount && <td>{f.accountName}</td>}
                    <td>
                      {f.label}
                      {f.internal && <small className="muted"> · between own accounts</small>}
                      {f.pending && <span className="badge muted" style={{ marginLeft: 6 }}>PENDING</span>}
                      {f.kind === "OTHER" && <span className="badge muted" style={{ marginLeft: 6 }}>UNCLASSIFIED</span>}
                    </td>
                    <td>{fmtDate(f.valueDate)}{f.estimatedDate && <small className="muted" title="Estimated from the settlement cycle"> est.</small>}</td>
                    <td className={`num ${gainClass(f.amountNok)}`}>{nok(f.amountNok, { signed: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {c.flows.length > SHOWN && (
            <button type="button" className="link-button" style={{ marginTop: 10, fontSize: 13 }} onClick={() => setAll((v) => !v)} data-testid="cash-flows-toggle">
              {all ? "Show fewer" : `Show all ${c.flows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
