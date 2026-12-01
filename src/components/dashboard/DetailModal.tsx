"use client";

import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/Modal";
import { api } from "@/lib/api-client";
import { googleFinanceUrl } from "@/lib/links";
import type { InstrumentDetail, TransactionView } from "@/lib/services/dashboard-data";
import type { AccountSlice } from "@/lib/finance/valuation";
import { actionBadgeClass, arrow, fmtDate, fmtDateTime, FX_STATUS_LABEL, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL, splitLabel } from "@/lib/format";
import type { Scope } from "@/lib/validation";
import { EventItems, NewsItems } from "./NewsEvents";
import { n, type SortColumn, useSort } from "./useSort";

export function DetailModal({ instrumentId, scope, onClose }: { instrumentId: string | null; scope: Scope; onClose: () => void }) {
  const [detail, setDetail] = useState<InstrumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!instrumentId) return;
    let cancelled = false;
    void api<InstrumentDetail>(`/api/instruments/${instrumentId}?scope=${scope}`).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setDetail(r.data);
        setError(null);
      } else setError(r.errors.join("; "));
    });
    return () => {
      cancelled = true;
    };
  }, [instrumentId, scope]);

  useEffect(() => {
    if (!instrumentId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale content when the dialog closes
      setDetail(null);
    }
  }, [instrumentId]);

  const d = detail && detail.instrument.id === instrumentId ? detail : null;
  const p = d?.position;

  return (
    <Modal
      open={!!instrumentId}
      onClose={onClose}
      wide
      testId="detail-modal"
      title={d ? `${d.instrument.name} · ${d.instrument.ticker}` : "Loading…"}
      subtitle={d ? `${d.instrument.mic} · ${d.instrument.currency}${d.instrument.isin ? ` · ${d.instrument.isin}` : ""}${d.instrument.sector ? ` · ${d.instrument.sector}` : ""}` : undefined}
    >
      {error && <div className="errors" role="alert">{error}</div>}
      {!d && !error && <p className="muted">Loading…</p>}
      {d && (
        <>
          <div className="modal-section" style={{ marginTop: 0 }}>
            <h3>Shared quote</h3>
            <div className="kv">
              <div>
                <small>Latest price</small>
                <b>{d.quote ? money(d.quote.price, d.quote.currency) : "No quote"}</b>
                {d.quote && <small>{QUOTE_STATUS_LABEL[d.quote.status]}{d.quote.delayMinutes ? ` ${d.quote.delayMinutes} min` : ""} · {fmtDateTime(d.quote.marketTimestamp)}</small>}
                <small>
                  <a href={googleFinanceUrl(d.instrument.ticker, d.instrument.mic)} target="_blank" rel="noopener noreferrer" data-testid="price-chart-link" title="Live price and price chart on Google Finance (opens in a new tab)">
                    Price chart on Google Finance ↗
                  </a>
                </small>
              </div>
              <div>
                <small>Source</small>
                <b style={{ fontSize: 13 }}>{d.quote ? (d.quote.sourceUrl ? <a href={d.quote.sourceUrl} target="_blank" rel="noopener noreferrer">{d.quote.provider}</a> : d.quote.provider) : "—"}</b>
                {d.quote && <small>Retrieved {fmtDateTime(d.quote.retrievedAt)}</small>}
              </div>
              <div>
                <small>NOK per {d.instrument.currency}</small>
                <b>{d.fx.rate ?? "—"}</b>
                <small>{FX_STATUS_LABEL[d.fx.status]}{d.fx.date ? ` · ${fmtDate(d.fx.date)}` : ""}</small>
              </div>
            </div>
          </div>

          <div className="modal-section">
            <h3>{scope === "family" ? "Family position" : `${scope === "darius" ? "Darius’s" : "Rona’s"} position`}</h3>
            {p ? (
              <>
                <div className="kv">
                  <div><small>Shares</small><b>{qty(p.quantity)}</b><small>{p.active ? "Active" : p.bankruptAt ? `BANKRUPT · written off ${fmtDate(p.bankruptAt)}` : p.convertedAt ? `CONVERTED · ${fmtDate(p.convertedAt)}` : "CLOSED"}</small></div>
                  <div><small>Avg. cost (incl. fees)</small><b>{p.active && p.avgCostNative ? money(p.avgCostNative, d.instrument.currency) : "—"}</b></div>
                  <div><small>Open cost basis</small><b>{nok(p.costNok)}</b></div>
                  <div><small>Value (NOK)</small><b>{p.valueNok !== null ? nok(p.valueNok) : "—"}</b></div>
                  <div><small>Unrealized P/L</small><b className={gainClass(p.unrealizedNok)}>{p.unrealizedNok !== null ? `${arrow(p.unrealizedNok)}${nok(p.unrealizedNok, { signed: true })}` : "—"}</b><small>{pct(p.unrealizedPct, { signed: true })}</small></div>
                  <div><small>Realized P/L</small><b className={gainClass(p.realizedNok)}>{nok(p.realizedNok, { signed: true })}</b></div>
                </div>
                <h4 className="kv-heading">Lifetime</h4>
                <div className="kv" data-testid="lifetime">
                  <div title="Everything paid for purchases, including fees"><small>Total paid for purchases</small><b>{nok(p.investedNok)}</b></div>
                  <div title="Everything received from sales, after fees"><small>Total received from sales</small><b>{nok(p.proceedsNok)}</b></div>
                  <div title="Paid for purchases minus received from sales. Profit from sales lowers it, so it is not the amount you deposited. Negative means sales brought in more than purchases cost."><small>Net in shares (bought − sold)</small><b>{nok(p.netInvestedNok)}</b></div>
                  <div title="Realized P/L plus unrealized P/L"><small>Total return</small><b className={gainClass(p.totalReturnNok)}>{p.totalReturnNok !== null ? `${arrow(p.totalReturnNok)}${nok(p.totalReturnNok, { signed: true })}` : "—"}</b><small>{p.totalReturnNok === null ? "No current price" : "Realized + unrealized"}</small></div>
                </div>
                {p.accounts.length > 1 || scope === "family" ? (
                  <div className="table-wrap" style={{ marginTop: 10 }}>
                    <AccountsTable accounts={p.accounts} />
                  </div>
                ) : null}
              </>
            ) : (
              <p className="muted">No transactions for this company in this portfolio.</p>
            )}
          </div>

          <div className="modal-section">
            <h3>AI view for this portfolio</h3>
            {d.recommendations.length ? (
              d.recommendations.map((r, i) => (
                <div className="item" key={r.id} style={i > 0 ? { opacity: 0.75 } : undefined}>
                  <span className={actionBadgeClass(r.action)}>{r.action}</span>{" "}
                  {r.stale && <span className="badge muted">STALE</span>} <small>{fmtDate(r.createdAt)} · {r.horizon} · {r.agent}{r.referencePrice ? ` · ref. ${money(r.referencePrice, r.referenceCurrency ?? d.instrument.currency)}` : ""}</small>
                  <p>{r.rationale}</p>
                  {r.invalidationConditions.length > 0 && <p style={{ fontSize: 12 }}><b>Invalidated if:</b> {r.invalidationConditions.join("; ")}</p>}
                </div>
              ))
            ) : (
              <p className="muted">No recommendation imported for this portfolio.</p>
            )}
          </div>

          <div className="modal-section">
            <h3>Shared company research</h3>
            {d.research ? (
              <div>
                <small>As of {fmtDateTime(d.research.asOf)} · {d.research.agent}{d.research.model ? ` (${d.research.model})` : ""}</small>
                <p style={{ marginTop: 6, lineHeight: 1.6 }}>{d.research.summary}</p>
                {d.research.evidence.length > 0 && (
                  <ul style={{ color: "#65738a", lineHeight: 1.55 }}>
                    {d.research.evidence.map((e, i) => (
                      <li key={i}>
                        {e.statement}{" "}
                        {e.sourceIds.map((sid) => {
                          const s = d.research!.sources.find((x) => x.key === sid);
                          return s ? <a key={sid} href={s.url} target="_blank" rel="noopener noreferrer">[{s.publisher ?? new URL(s.url).hostname}]</a> : null;
                        })}
                      </li>
                    ))}
                  </ul>
                )}
                {d.research.risks.length > 0 && <p style={{ fontSize: 13 }}><b>Risks:</b> {d.research.risks.join("; ")}</p>}
                {d.research.catalysts.length > 0 && <p style={{ fontSize: 13 }}><b>Catalysts:</b> {d.research.catalysts.join("; ")}</p>}
              </div>
            ) : (
              <p className="muted">No company research imported.</p>
            )}
          </div>

          <div className="modal-section">
            <h3>News</h3>
            {d.news.length ? <NewsItems news={d.news} /> : <p className="muted">No news imported.</p>}
          </div>
          <div className="modal-section">
            <h3>Events</h3>
            {d.events.length ? <EventItems events={d.events} /> : <p className="muted">No events imported.</p>}
          </div>

          <div className="modal-section">
            <h3>{scope === "family" ? "All family transactions" : "Transactions"}</h3>
            {d.transactions.length ? (
              <div className="table-wrap">
                <TransactionsTable transactions={d.transactions} scope={scope} />
              </div>
            ) : (
              <p className="muted">No transactions in this portfolio.</p>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

const ACCOUNT_COLUMNS: SortColumn<AccountSlice>[] = [
  { key: "owner", label: "Owner", value: (a) => (a.profileId === "darius" ? "Darius" : "Rona") },
  { key: "account", label: "Account", value: (a) => a.accountName },
  { key: "shares", label: "Shares", num: true, value: (a) => n(a.quantity) },
  { key: "cost", label: "Open cost", num: true, value: (a) => n(a.costNok) },
  { key: "realized", label: "Realized", num: true, value: (a) => n(a.realizedNok) },
];

function AccountsTable({ accounts }: { accounts: AccountSlice[] }) {
  const { sorted, header } = useSort(accounts, ACCOUNT_COLUMNS);
  return (
    <table className="data">
      <thead><tr>{ACCOUNT_COLUMNS.map(header)}</tr></thead>
      <tbody>
        {sorted.map((a) => (
          <tr key={a.accountId}><td>{a.profileId === "darius" ? "Darius" : "Rona"}</td><td>{a.accountName}</td><td className="num">{qty(a.quantity)}</td><td className="num">{nok(a.costNok)}</td><td className="num">{nok(a.realizedNok, { signed: true })}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

const TYPE_LABEL: Partial<Record<TransactionView["type"], string>> = { CASH_IN_LIEU: "FRACTION PAID", CASH_DISTRIBUTION: "CASH PAID" };
/** Price/fee/FX only mean money for trades and fractional payouts. */
const isTrade = (t: TransactionView) => t.type === "BUY" || t.type === "SELL" || t.type === "CASH_IN_LIEU" || t.type === "CASH_DISTRIBUTION";

function TransactionsTable({ transactions, scope }: { transactions: TransactionView[]; scope: Scope }) {
  const columns = useMemo<SortColumn<TransactionView>[]>(() => [
    { key: "date", label: "Date", value: (t) => t.executedAt },
    ...(scope === "family" ? [{ key: "owner", label: "Owner", value: (t: TransactionView) => t.ownerName }] : []),
    { key: "account", label: "Account", value: (t) => t.accountName },
    { key: "type", label: "Type", value: (t) => TYPE_LABEL[t.type] ?? t.type },
    { key: "shares", label: "Shares", num: true, value: (t) => (t.type === "SPLIT" ? null : n(t.quantity)) },
    { key: "price", label: "Price", num: true, value: (t) => (isTrade(t) ? n(t.price) : null) },
    { key: "fee", label: "Fee / tax", num: true, value: (t) => (t.type === "BUY" || t.type === "SELL" || t.type === "CASH_DISTRIBUTION" ? n(t.feeAmount) : null) },
    { key: "fx", label: "FX", num: true, value: (t) => (isTrade(t) && t.fxSource !== "base" ? n(t.fxRate) : null) },
    { key: "settled", label: "Settled NOK", num: true, value: (t) => n(t.settlementNok) },
    { key: "notes", label: "Ref / notes", value: (t) => [t.brokerReference, t.notes].filter(Boolean).join(" · ") || null },
  ], [scope]);
  const { sorted, header } = useSort(transactions, columns);
  return (
    <table className="data" data-testid="detail-transactions">
      <thead>
        <tr>{columns.map(header)}</tr>
      </thead>
      <tbody>
        {sorted.map((t) => (
          <tr key={t.id}>
            <td>{fmtDateTime(t.executedAt)}</td>
            {scope === "family" && <td>{t.ownerName}</td>}
            <td>{t.accountName}</td>
            <td><span className={t.type === "BUY" ? "badge" : t.type === "SELL" || t.type === "BANKRUPTCY" || t.type === "CASH_IN_LIEU" || t.type === "CASH_DISTRIBUTION" ? "badge sell" : "badge muted"}>{TYPE_LABEL[t.type] ?? t.type}</span></td>
            {t.type === "SPLIT" ? (
              <>
                <td className="num">{splitLabel(t)}</td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">—</td>
              </>
            ) : t.type === "CASH_IN_LIEU" ? (
              <>
                <td className="num">{qty(t.quantity)}<br /><small>fraction</small></td>
                <td className="num">{Number(t.price) === 0 ? <small>cash not recorded</small> : money(t.price, t.currency)}</td>
                <td className="num">—</td>
                <td className="num">{t.fxSource === "base" ? "—" : t.fxRate}</td>
                <td className="num">—</td>
              </>
            ) : t.type === "BANKRUPTCY" || t.type === "CONVERT_OUT" ? (
              <>
                <td className="num">{qty(t.quantity)}<br /><small>{t.type === "BANKRUPTCY" ? "written off" : "exchanged"}</small></td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">—</td>
              </>
            ) : (
              <>
                <td className="num">{qty(t.quantity)}</td>
                <td className="num">{money(t.price, t.currency)}</td>
                <td className="num">{money(t.feeAmount, t.feeCurrency)}</td>
                <td className="num">{t.fxRate}<br /><small>{t.fxSource}</small></td>
                <td className="num" title="Exact amount on the contract note (Oppgjørsbeløp); used for cost and realized P/L">{t.settlementNok ? money(t.settlementNok, "NOK") : "—"}</td>
              </>
            )}
            <td style={{ whiteSpace: "normal", maxWidth: 200 }}><small>{[t.brokerReference, t.notes].filter(Boolean).join(" · ") || "—"}</small></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
