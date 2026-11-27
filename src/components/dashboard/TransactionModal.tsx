"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Decimal from "decimal.js";
import { Modal } from "@/components/Modal";
import { api } from "@/lib/api-client";
import { money, nok } from "@/lib/format";
import type { TransactionView } from "@/lib/services/dashboard-data";
import type { InstrumentOption, SharedData } from "@/lib/types";

const COMMON_MICS = [
  { mic: "XOSL", label: "Oslo Børs (XOSL)", currency: "NOK" },
  { mic: "XNAS", label: "Nasdaq (XNAS)", currency: "USD" },
  { mic: "XNYS", label: "NYSE (XNYS)", currency: "USD" },
  { mic: "XAMS", label: "Euronext Amsterdam (XAMS)", currency: "EUR" },
  { mic: "XPAR", label: "Euronext Paris (XPAR)", currency: "EUR" },
  { mic: "XETR", label: "Xetra (XETR)", currency: "EUR" },
  { mic: "XSTO", label: "Nasdaq Stockholm (XSTO)", currency: "SEK" },
  { mic: "XCSE", label: "Nasdaq Copenhagen (XCSE)", currency: "DKK" },
  { mic: "XLON", label: "London (XLON)", currency: "GBP" },
];

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localTime(d = new Date()) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function isDecimal(s: string) {
  return /^\d+([.,]\d+)?$/.test(s.trim());
}
function D(s: string) {
  return new Decimal(s.trim().replace(",", "."));
}

interface FormState {
  accountId: string;
  newAccount: boolean;
  accountName: string;
  broker: string;
  accountType: "ordinary" | "ASK" | "other" | "unknown";
  instrumentId: string;
  newInstrument: boolean;
  ticker: string;
  mic: string;
  name: string;
  instCurrency: string;
  sector: string;
  country: string;
  isin: string;
  type: "BUY" | "SELL";
  date: string;
  time: string;
  quantity: string;
  price: string;
  feeAmount: string;
  feeCurrency: string;
  fxRate: string;
  fxSource: "broker" | "estimated" | "base";
  brokerReference: string;
  notes: string;
}

function initialState(accounts: SharedData["accounts"], editing: TransactionView | null, presetInstrumentId?: string): FormState {
  const now = new Date();
  if (editing) {
    const d = new Date(editing.executedAt);
    return {
      accountId: editing.accountId, newAccount: false, accountName: "", broker: "", accountType: "ordinary",
      instrumentId: editing.instrumentId, newInstrument: false, ticker: "", mic: "XNAS", name: "", instCurrency: "USD", sector: "", country: "", isin: "",
      type: editing.type, date: localDate(d), time: localTime(d), quantity: editing.quantity, price: editing.price,
      feeAmount: editing.feeAmount, feeCurrency: editing.feeCurrency, fxRate: editing.fxRate, fxSource: editing.fxSource as FormState["fxSource"],
      brokerReference: editing.brokerReference ?? "", notes: editing.notes ?? "",
    };
  }
  return {
    accountId: accounts[0]?.id ?? "", newAccount: accounts.length === 0, accountName: accounts.length === 0 ? "Main account" : "", broker: "", accountType: "ordinary",
    instrumentId: presetInstrumentId ?? "", newInstrument: false, ticker: "", mic: "XNAS", name: "", instCurrency: "USD", sector: "", country: "", isin: "",
    type: "BUY", date: localDate(now), time: localTime(now), quantity: "", price: "", feeAmount: "0", feeCurrency: "", fxRate: "", fxSource: "broker",
    brokerReference: "", notes: "",
  };
}

export function TransactionModal({ open, profileId, profileName, shared, editing, presetInstrumentId, onClose, onSaved }: {
  open: boolean;
  profileId: "darius" | "rona";
  profileName: string;
  shared: SharedData;
  editing: TransactionView | null;
  presetInstrumentId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const accounts = useMemo(() => shared.accounts.filter((a) => a.profileId === profileId), [shared.accounts, profileId]);
  const [f, setF] = useState<FormState>(() => initialState(accounts, editing, presetInstrumentId));
  const [search, setSearch] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [fxHint, setFxHint] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the form each time the dialog opens
      setF(initialState(accounts, editing, presetInstrumentId));
      setSearch("");
      setErrors([]);
      setDuplicates([]);
      setFxHint(null);
    }
  }, [open, editing, accounts, presetInstrumentId]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const selected: InstrumentOption | undefined = shared.instruments.find((i) => i.id === f.instrumentId);
  const currency = f.newInstrument ? f.instCurrency.toUpperCase() : (selected?.currency ?? "");
  const isNok = currency === "NOK";
  const feeCurrency = f.feeCurrency || currency;
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shared.instruments.filter((i) => !q || i.ticker.toLowerCase().includes(q) || i.name.toLowerCase().includes(q)).slice(0, 30);
  }, [search, shared.instruments]);

  const preview = useMemo(() => {
    if (!currency || !isDecimal(f.quantity) || !isDecimal(f.price)) return null;
    const gross = D(f.quantity).times(D(f.price));
    const fx = isNok ? new Decimal(1) : isDecimal(f.fxRate) ? D(f.fxRate) : null;
    const fee = isDecimal(f.feeAmount || "0") ? D(f.feeAmount || "0") : new Decimal(0);
    if (!fx) return { gross: gross.toString(), nok: null };
    const feeNok = feeCurrency === "NOK" ? fee : fee.times(fx);
    const total = f.type === "BUY" ? gross.times(fx).plus(feeNok) : gross.times(fx).minus(feeNok);
    return { gross: gross.toString(), nok: total.toString() };
  }, [currency, f.quantity, f.price, f.fxRate, f.feeAmount, f.type, feeCurrency, isNok]);

  async function suggestFx() {
    setFxHint(null);
    const r = await api<{ rate: string; date: string; provider: string }>(`/api/fx?currency=${encodeURIComponent(currency)}&date=${f.date}`);
    if (r.ok && r.data) {
      setF((s) => ({ ...s, fxRate: r.data!.rate, fxSource: "estimated" }));
      setFxHint(`Estimated from ${r.data.provider} rate for ${r.data.date}. Replace with your broker’s actual rate if available.`);
    } else {
      setFxHint(`No stored ${currency}/NOK rate on or before ${f.date}. Enter the rate from your broker’s contract note.`);
    }
  }

  async function submit(confirmDuplicate = false) {
    setErrors([]);
    const local = new Date(`${f.date}T${f.time || "12:00"}`);
    if (Number.isNaN(local.getTime())) {
      setErrors(["Enter a valid execution date and time."]);
      return;
    }
    const body = {
      profileId,
      ...(f.newAccount ? { newAccount: { name: f.accountName, broker: f.broker || null, accountType: f.accountType, currency: "NOK" } } : { accountId: f.accountId }),
      ...(f.newInstrument
        ? { newInstrument: { ticker: f.ticker, mic: f.mic, name: f.name, currency: f.instCurrency, sector: f.sector || null, country: f.country || null, isin: f.isin || null } }
        : { instrumentId: f.instrumentId }),
      type: f.type,
      executedAt: local.toISOString(),
      quantity: f.quantity,
      price: f.price,
      currency,
      feeAmount: f.feeAmount || "0",
      feeCurrency,
      fxRate: isNok ? "1" : f.fxRate,
      fxSource: isNok ? "base" : f.fxSource,
      brokerReference: f.brokerReference || null,
      notes: f.notes || null,
      confirmDuplicate,
    };
    setSaving(true);
    const r = await api(editing ? `/api/transactions/${editing.id}` : "/api/transactions", { method: editing ? "PUT" : "POST", body });
    setSaving(false);
    if (r.ok) {
      setDuplicates([]);
      onSaved();
      onClose();
      router.refresh();
      return;
    }
    if (r.code === "DUPLICATE_WARNING") {
      setDuplicates(r.errors);
      return;
    }
    setErrors(r.errors);
  }

  return (
    <Modal open={open} onClose={onClose} title={`${editing ? "Edit" : "Add"} transaction · ${profileName}`} testId="transaction-modal">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
        noValidate={false}
      >
        <div className="form-grid">
          <label className="field">
            Portfolio
            <input value={profileName} readOnly aria-readonly="true" />
          </label>
          <label className="field">
            Account
            <select
              value={f.newAccount ? "__new" : f.accountId}
              onChange={(e) => (e.target.value === "__new" ? setF((s) => ({ ...s, newAccount: true })) : setF((s) => ({ ...s, newAccount: false, accountId: e.target.value })))}
              required
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}{a.broker ? ` · ${a.broker}` : ""} ({a.accountType})</option>
              ))}
              <option value="__new">＋ New account…</option>
            </select>
          </label>
        </div>
        {f.newAccount && (
          <fieldset className="box">
            <legend>New account for {profileName}</legend>
            <div className="form-grid">
              <label className="field">Account name<input value={f.accountName} onChange={(e) => set("accountName", e.target.value)} required maxLength={80} /></label>
              <label className="field">Broker (optional)<input value={f.broker} onChange={(e) => set("broker", e.target.value)} maxLength={80} /></label>
              <label className="field full">
                Account type
                <select value={f.accountType} onChange={(e) => set("accountType", e.target.value as FormState["accountType"])}>
                  <option value="ordinary">Ordinary</option>
                  <option value="ASK">ASK (aksjesparekonto)</option>
                  <option value="other">Other</option>
                  <option value="unknown">Unknown</option>
                </select>
                <span className="hint">Metadata only — FamilyFolio does not calculate tax.</span>
              </label>
            </div>
          </fieldset>
        )}

        <fieldset className="box">
          <legend>Company</legend>
          {!f.newInstrument ? (
            <>
              <label className="field">
                Search company
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ticker or name" aria-controls="instrument-options" />
              </label>
              <ul className="options-list" id="instrument-options" aria-label="Companies">
                {matches.map((i) => (
                  <li key={i.id}>
                    <button type="button" aria-pressed={i.id === f.instrumentId} onClick={() => setF((s) => ({ ...s, instrumentId: i.id, feeCurrency: "" }))}>
                      <span><b>{i.ticker}</b> · {i.name}</span>
                      <small>{i.mic} · {i.currency}</small>
                    </button>
                  </li>
                ))}
                {matches.length === 0 && <li className="muted" style={{ padding: "8px 12px" }}>No matching company.</li>}
              </ul>
              {selected && <small style={{ display: "block", marginTop: 6 }}>Selected: <b>{selected.ticker}</b> {selected.name} · {selected.mic} · trades in {selected.currency}</small>}
              <button type="button" style={{ marginTop: 10 }} onClick={() => setF((s) => ({ ...s, newInstrument: true, instrumentId: "", ticker: search.toUpperCase(), feeCurrency: "" }))}>＋ Add new company</button>
            </>
          ) : (
            <>
              <div className="form-grid">
                <label className="field">Ticker<input value={f.ticker} onChange={(e) => set("ticker", e.target.value.toUpperCase())} required maxLength={15} /></label>
                <label className="field">
                  Exchange (MIC)
                  <input list="mic-options" value={f.mic} onChange={(e) => {
                    const mic = e.target.value.toUpperCase();
                    const known = COMMON_MICS.find((m) => m.mic === mic);
                    setF((s) => ({ ...s, mic, instCurrency: known ? known.currency : s.instCurrency, feeCurrency: "" }));
                  }} required maxLength={4} />
                  <datalist id="mic-options">{COMMON_MICS.map((m) => <option key={m.mic} value={m.mic}>{m.label}</option>)}</datalist>
                  <span className="hint">Same ticker on different exchanges is a different instrument.</span>
                </label>
                <label className="field full">Company name<input value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} /></label>
                <label className="field">Trading currency<input value={f.instCurrency} onChange={(e) => setF((s) => ({ ...s, instCurrency: e.target.value.toUpperCase(), feeCurrency: "" }))} required maxLength={3} pattern="[A-Za-z]{3}" /></label>
                <label className="field">ISIN (optional)<input value={f.isin} onChange={(e) => set("isin", e.target.value.toUpperCase())} maxLength={12} /></label>
                <label className="field">Sector (optional)<input value={f.sector} onChange={(e) => set("sector", e.target.value)} maxLength={80} /></label>
                <label className="field">Country (optional)<input value={f.country} onChange={(e) => set("country", e.target.value)} maxLength={80} /></label>
              </div>
              <button type="button" onClick={() => setF((s) => ({ ...s, newInstrument: false }))}>Choose existing company instead</button>
            </>
          )}
        </fieldset>

        <div className="form-grid">
          <div className="field">
            <span id="tx-type-label">Type</span>
            <div className="segmented" role="group" aria-labelledby="tx-type-label" style={{ display: "flex" }}>
              {(["BUY", "SELL"] as const).map((t) => (
                <button key={t} type="button" className={f.type === t ? "active" : ""} aria-pressed={f.type === t} onClick={() => set("type", t)} style={{ flex: 1 }}>{t}</button>
              ))}
            </div>
          </div>
          <div className="form-grid" style={{ gap: "0 8px" }}>
            <label className="field">Execution date<input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} required max={localDate()} /></label>
            <label className="field">Time<input type="time" value={f.time} onChange={(e) => set("time", e.target.value)} required /></label>
          </div>
          <label className="field">Shares<input inputMode="decimal" value={f.quantity} onChange={(e) => set("quantity", e.target.value)} required placeholder="e.g. 10 or 0.5" /></label>
          <label className="field">
            Execution price{currency ? ` (${currency})` : ""}
            <input inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} required placeholder="Price from contract note" />
            <span className="hint">Actual execution price — never the current quote.</span>
          </label>
          <label className="field">Fees<input inputMode="decimal" value={f.feeAmount} onChange={(e) => set("feeAmount", e.target.value)} /></label>
          <label className="field">
            Fee currency
            <select value={feeCurrency} onChange={(e) => set("feeCurrency", e.target.value)} disabled={!currency}>
              {currency && <option value={currency}>{currency}</option>}
              {currency !== "NOK" && <option value="NOK">NOK</option>}
            </select>
          </label>
        </div>

        {currency && !isNok && (
          <fieldset className="box">
            <legend>Execution FX to NOK</legend>
            <div className="form-grid">
              <label className="field">
                NOK per 1 {currency}
                <input inputMode="decimal" value={f.fxRate} onChange={(e) => setF((s) => ({ ...s, fxRate: e.target.value }))} required />
              </label>
              <label className="field">
                Rate source
                <select value={f.fxSource} onChange={(e) => set("fxSource", e.target.value as FormState["fxSource"])}>
                  <option value="broker">Broker actual</option>
                  <option value="estimated">Estimated</option>
                </select>
              </label>
            </div>
            <button type="button" onClick={() => void suggestFx()}>Suggest stored rate for {f.date}</button>
            {fxHint && <p className="notice notice-inline" role="status">{fxHint}</p>}
          </fieldset>
        )}
        {isNok && <p className="muted" style={{ fontSize: 12 }}>NOK instrument — FX rate is 1.</p>}

        <div className="form-grid">
          <label className="field">Broker reference (optional)<input value={f.brokerReference} onChange={(e) => set("brokerReference", e.target.value)} maxLength={80} /></label>
          <label className="field">Notes (optional)<input value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={1000} /></label>
        </div>

        {preview && (
          <p className="notice info notice-inline" role="status">
            {f.type === "BUY" ? "Cost" : "Proceeds"}: {money(preview.gross, currency)} gross
            {preview.nok ? ` · ${nok(preview.nok)} ${f.type === "BUY" ? "incl." : "after"} fees` : " · enter FX rate for NOK amount"}
          </p>
        )}

        {errors.length > 0 && (
          <div className="errors" role="alert">
            Could not save:
            <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </div>
        )}
        {duplicates.length > 0 && (
          <div className="notice" role="alert">
            Possible duplicate:
            <ul style={{ margin: "4px 0 8px", paddingLeft: 18 }}>{duplicates.map((e, i) => <li key={i}>{e}</li>)}</ul>
            <button type="button" className="primary" onClick={() => void submit(true)} disabled={saving}>Save anyway</button>
          </div>
        )}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={saving || (!f.newInstrument && !f.instrumentId)} data-testid="save-transaction">
            {saving ? "Saving…" : editing ? "Save changes" : "Save transaction"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
