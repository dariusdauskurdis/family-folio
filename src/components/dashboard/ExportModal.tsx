"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import type { Scope } from "@/lib/validation";

export function ExportModal({ open, onClose, scope, name, accountId = null, accountName = null }: { open: boolean; onClose: () => void; scope: Scope; name: string; accountId?: string | null; accountName?: string | null }) {
  const [opts, setOpts] = useState({ transactions: false, realized: true, sources: true, hideAmounts: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(Object.entries(opts).filter(([, v]) => v).map(([k]) => [k, "1"]));
  if (accountId) params.set("account", accountId);
  const query = params.toString();

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${scope}/pdf?${query}`, { cache: "no-store" });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.errors?.join("; ") ?? `PDF generation failed (${res.status})`);
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? `familyfolio-${scope}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (k: keyof typeof opts, label: string, hint?: string) => (
    <label className="field" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <input type="checkbox" checked={opts[k]} onChange={(e) => setOpts((o) => ({ ...o, [k]: e.target.checked }))} style={{ width: "auto", marginTop: 3 }} />
      <span>{label}{hint && <span className="hint">{hint}</span>}</span>
    </label>
  );

  return (
    <Modal open={open} onClose={onClose} title={`Export ${name} PDF`} testId="export-modal">
      <p className="muted" style={{ lineHeight: 1.6 }}>
        A4 report for the <b>{name}</b> portfolio{accountName ? <> — account <b>{accountName}</b> only</> : " only"}: summary metrics, value chart, allocation, holdings, investment briefing, related news and events.
        The file is downloaded to this computer and never sent anywhere.
      </p>
      <div className="modal-section">
        {toggle("transactions", "Include transaction and cash history", scope === "family" ? "Includes both Darius’s and Rona’s transactions." : `Only ${name}’s transactions.`)}
        {toggle("realized", "Include realized P/L")}
        {toggle("sources", "Include source appendix")}
        {toggle("hideAmounts", "Hide sensitive amounts", "NOK amounts and share counts are masked; percentages remain.")}
      </div>
      {error && (
        <div className="errors" role="alert">
          {error}
          <p style={{ marginTop: 6 }}>
            Fallback: <a href={`/report/${scope}?${query}&autoprint=1`} target="_blank" rel="noopener">open the print view</a> and use your browser’s “Save as PDF”.
          </p>
        </div>
      )}
      <div className="form-actions">
        <a href={`/report/${scope}?${query}`} target="_blank" rel="noopener" style={{ alignSelf: "center", marginRight: "auto", fontSize: 13 }}>Preview</a>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" className="primary" onClick={() => void generate()} disabled={busy} data-testid="generate-pdf">{busy ? "Generating…" : "Download PDF"}</button>
      </div>
    </Modal>
  );
}
