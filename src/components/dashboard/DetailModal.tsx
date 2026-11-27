"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Modal } from "@/components/Modal";
import { api } from "@/lib/api-client";
import type { InstrumentDetail, TransactionView } from "@/lib/services/dashboard-data";
import { actionBadgeClass, arrow, fmtDate, fmtDateTime, fmtShortDate, FX_STATUS_LABEL, gainClass, money, nok, pct, qty, QUOTE_STATUS_LABEL } from "@/lib/format";
import type { Scope } from "@/lib/validation";
import { EventItems, NewsItems } from "./NewsEvents";

export function DetailModal({ instrumentId, scope, version, onClose, onEdit, onChanged, onAdd }: {
  instrumentId: string | null;
  scope: Scope;
  version: number;
  onClose: () => void;
  onEdit: (tx: TransactionView) => void;
  onChanged: () => void;
  onAdd: (instrumentId: string) => void;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<InstrumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string[]>([]);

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
  }, [instrumentId, scope, version]);

  useEffect(() => {
    if (!instrumentId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale content when the dialog closes
      setDetail(null);
      setConfirmDelete(null);
      setDeleteError([]);
    }
  }, [instrumentId]);

  const personal = scope !== "family";
  const d = detail && detail.instrument.id === instrumentId ? detail : null;
  const p = d?.position;

  async function doDelete(tx: TransactionView) {
    const r = await api(`/api/transactions/${tx.id}`, { method: "DELETE", body: { profileId: scope } });
    if (r.ok) {
      setConfirmDelete(null);
      setDeleteError([]);
      onChanged();
      router.refresh();
    } else setDeleteError(r.errors);
  }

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
                  <div><small>Shares</small><b>{qty(p.quantity)}</b><small>{p.active ? "Active" : "CLOSED"}</small></div>
                  <div><small>Avg. cost (incl. fees)</small><b>{p.active && p.avgCostNative ? money(p.avgCostNative, d.instrument.currency) : "—"}</b></div>
                  <div><small>Open cost basis</small><b>{nok(p.costNok)}</b></div>
                  <div><small>Value (NOK)</small><b>{p.valueNok !== null ? nok(p.valueNok) : "—"}</b></div>
                  <div><small>Unrealized P/L</small><b className={gainClass(p.unrealizedNok)}>{p.unrealizedNok !== null ? `${arrow(p.unrealizedNok)}${nok(p.unrealizedNok, { signed: true })}` : "—"}</b><small>{pct(p.unrealizedPct, { signed: true })}</small></div>
                  <div><small>Realized P/L</small><b className={gainClass(p.realizedNok)}>{nok(p.realizedNok, { signed: true })}</b></div>
                </div>
                {p.accounts.length > 1 || scope === "family" ? (
                  <div className="table-wrap" style={{ marginTop: 10 }}>
                    <table className="data">
                      <thead><tr><th>Owner</th><th>Account</th><th className="num">Shares</th><th className="num">Open cost</th><th className="num">Realized</th></tr></thead>
                      <tbody>
                        {p.accounts.map((a) => (
                          <tr key={a.accountId}><td>{a.profileId === "darius" ? "Darius" : "Rona"}</td><td>{a.accountName}</td><td className="num">{qty(a.quantity)}</td><td className="num">{nok(a.costNok)}</td><td className="num">{nok(a.realizedNok, { signed: true })}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="muted">No transactions for this company in this portfolio.</p>
            )}
          </div>

          <div className="modal-section">
            <h3>Price history (daily close, {d.instrument.currency})</h3>
            {d.closes.length > 1 ? (
              <div style={{ width: "100%", height: 180 }} role="img" aria-label={`Daily closing prices from ${fmtDate(d.closes[0]!.date)} to ${fmtDate(d.closes.at(-1)!.date)}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={d.closes} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e7ecf3" strokeDasharray="4 4" />
                    <XAxis dataKey="date" tickFormatter={fmtShortDate} tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} minTickGap={40} />
                    <YAxis tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} width={50} domain={["auto", "auto"]} />
                    <Tooltip formatter={(v) => [money(v as number, d.instrument.currency), "Close"]} labelFormatter={(l) => fmtDate(String(l))} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                    <Line type="monotone" dataKey="close" stroke="#306b9f" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="muted">No daily price history imported.</p>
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
            <div className="heading" style={{ marginBottom: 8 }}>
              <h3>{scope === "family" ? "All family transactions" : "Transactions"}</h3>
              {personal && <button type="button" className="primary" onClick={() => onAdd(d.instrument.id)}>＋ Add transaction</button>}
            </div>
            {deleteError.length > 0 && <div className="errors" role="alert">{deleteError.join(" ")}</div>}
            {d.transactions.length ? (
              <div className="table-wrap">
                <table className="data" data-testid="detail-transactions">
                  <thead>
                    <tr>
                      <th>Date</th>
                      {scope === "family" && <th>Owner</th>}
                      <th>Account</th><th>Type</th><th className="num">Shares</th><th className="num">Price</th><th className="num">Fee</th><th className="num">FX</th><th>Ref / notes</th>
                      {personal && <th><span className="sr-only">Actions</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {d.transactions.map((t) => (
                      <tr key={t.id}>
                        <td>{fmtDateTime(t.executedAt)}</td>
                        {scope === "family" && <td>{t.ownerName}</td>}
                        <td>{t.accountName}</td>
                        <td><span className={t.type === "BUY" ? "badge" : "badge sell"}>{t.type}</span></td>
                        <td className="num">{qty(t.quantity)}</td>
                        <td className="num">{money(t.price, t.currency)}</td>
                        <td className="num">{money(t.feeAmount, t.feeCurrency)}</td>
                        <td className="num">{t.fxRate}<br /><small>{t.fxSource}</small></td>
                        <td style={{ whiteSpace: "normal", maxWidth: 200 }}><small>{[t.brokerReference, t.notes].filter(Boolean).join(" · ") || "—"}</small></td>
                        {personal && (
                          <td>
                            {confirmDelete === t.id ? (
                              <span style={{ display: "inline-flex", gap: 6 }}>
                                <button type="button" className="danger-solid" onClick={() => void doDelete(t)} style={{ padding: "5px 10px" }}>Confirm delete</button>
                                <button type="button" onClick={() => setConfirmDelete(null)} style={{ padding: "5px 10px" }}>Cancel</button>
                              </span>
                            ) : (
                              <span style={{ display: "inline-flex", gap: 6 }}>
                                <button type="button" onClick={() => onEdit(t)} style={{ padding: "5px 10px" }} aria-label={`Edit ${t.type} of ${t.quantity} on ${t.executedAt.slice(0, 10)}`}>Edit</button>
                                <button type="button" className="danger" onClick={() => setConfirmDelete(t.id)} style={{ padding: "5px 10px" }} aria-label={`Delete ${t.type} of ${t.quantity} on ${t.executedAt.slice(0, 10)}`}>Delete</button>
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No transactions in this portfolio.</p>
            )}
            {!personal && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>Family view is read-only. Switch to Darius or Rona to add, edit or delete transactions.</p>}
          </div>
        </>
      )}
    </Modal>
  );
}
