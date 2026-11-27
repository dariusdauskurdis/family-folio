"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/Modal";
import { api } from "@/lib/api-client";
import type { ResearchStatus } from "@/lib/services/dashboard-data";
import { fmtDateTime, FX_STATUS_LABEL, QUOTE_STATUS_LABEL } from "@/lib/format";

export const AGENT_PROMPT = `Read AGENTS.md and instructions/full-update.md. Export current research context, update shared prices/FX/news/events for unique active instruments, research material changes, prepare separate Darius and Rona analyses and combined Family analysis, validate and import the bundle. Do not change transactions. Report unavailable data and sources.`;

interface ImportReport { ok: boolean; dryRun: boolean; alreadyImported: boolean; errors: string[]; warnings: string[]; counts: Record<string, { inserted: number; skipped: number }> }

export function UpdateModal({ open, onClose, status }: { open: boolean; onClose: () => void; status: ResearchStatus }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [fileText, setFileText] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  async function run(dryRun: boolean) {
    if (!fileText) return;
    let bundle: unknown;
    try {
      bundle = JSON.parse(fileText);
    } catch (e) {
      setParseError(`Not valid JSON: ${(e as Error).message}`);
      return;
    }
    setParseError(null);
    setBusy(true);
    const r = await api<ImportReport>("/api/research/import", { method: "POST", body: { bundle, dryRun } });
    setBusy(false);
    if (r.data) setReport(r.data);
    else setReport({ ok: false, dryRun, alreadyImported: false, errors: r.errors, warnings: [], counts: {} });
    if (r.ok && !dryRun && r.data?.ok) router.refresh();
  }

  return (
    <Modal open={open} onClose={onClose} title="Research update" wide testId="update-modal">
      <p className="muted" style={{ lineHeight: 1.6 }}>
        FamilyFolio does not fetch market data or run agents by itself. Run Claude Code or Codex manually in this project folder with the prompt below;
        the agent exports a research context, writes a JSON bundle, validates it and imports it. You can also import a bundle file here.
      </p>

      <div className="modal-section">
        <h3>Status</h3>
        <div className="kv">
          <div>
            <small>Last successful update</small>
            <b style={{ fontSize: 13 }}>{status.lastRun ? fmtDateTime(status.lastRun.finishedAt) : "Never"}</b>
            {status.lastRun && <small>{status.lastRun.agent}{status.lastRun.model ? ` · ${status.lastRun.model}` : ""} · run {status.lastRun.id}</small>}
          </div>
          {status.analyses.map((a) => (
            <div key={a.scope}>
              <small>{a.scope === "family" ? "Family" : a.scope === "darius" ? "Darius" : "Rona"} analysis</small>
              <b style={{ fontSize: 13 }}>{a.asOf ? fmtDateTime(a.asOf) : "None"}</b>
              <small>{a.asOf ? (a.stale ? "⚠ Stale" : "Current") : "Not prepared"}</small>
            </div>
          ))}
        </div>
        {status.coverage.length > 0 ? (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data" aria-label="Data coverage for active companies">
              <thead><tr><th>Company</th><th>Quote</th><th>Quote time</th><th>FX</th><th>Research</th></tr></thead>
              <tbody>
                {status.coverage.map((c) => (
                  <tr key={c.ticker}>
                    <td><span className="symbol">{c.ticker}</span> <small>{c.name}</small></td>
                    <td>{c.quoteStatus === "missing" || c.quoteStatus === "stale" ? "⚠ " : ""}{QUOTE_STATUS_LABEL[c.quoteStatus]}</td>
                    <td>{fmtDateTime(c.marketTimestamp)}</td>
                    <td>{FX_STATUS_LABEL[c.fxStatus]}</td>
                    <td>{c.hasResearch ? "Yes" : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 8 }}>No active companies yet.</p>
        )}
      </div>

      <div className="modal-section">
        <h3>Agent prompt</h3>
        <pre className="prompt" data-testid="agent-prompt">{AGENT_PROMPT}</pre>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(AGENT_PROMPT).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          {copied ? "Copied ✓" : "Copy prompt"}
        </button>
        <p className="muted" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.6 }}>
          Instructions: <code>AGENTS.md</code>, <code>instructions/full-update.md</code> (and <code>update-prices.md</code>, <code>update-news.md</code>, <code>update-events.md</code>, <code>analyze-*.md</code>).
          <br />
          CLI: <code>npm run research:export</code> → agent writes <code>data/research-staging/&lt;runId&gt;.json</code> → <code>npm run research:validate -- &lt;file&gt;</code> → <code>npm run research:import -- &lt;file&gt;</code>.
          <br />
          Coding agents may send the exported context to their cloud service. The context contains no transaction history or account names.
        </p>
      </div>

      <div className="modal-section">
        <h3>Import a research bundle</h3>
        <input
          type="file"
          accept="application/json,.json"
          aria-label="Research bundle JSON file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            setReport(null);
            if (!file) return setFileText(null);
            if (file.size > 20 * 1024 * 1024) {
              setParseError("File is larger than 20 MB.");
              return;
            }
            setFileName(file.name);
            setFileText(await file.text());
          }}
        />
        <div className="form-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" disabled={!fileText || busy} onClick={() => void run(true)}>Validate (dry run)</button>
          <button type="button" className="primary" disabled={!fileText || busy} onClick={() => void run(false)}>Import {fileName}</button>
          <button type="button" onClick={() => router.refresh()}>Reload dashboard</button>
        </div>
        {parseError && <div className="errors" role="alert">{parseError}</div>}
        {report && (
          <div className={report.ok ? "notice info notice-inline" : "errors"} role="status" data-testid="import-report">
            <b>{report.ok ? (report.alreadyImported ? "Already imported — nothing changed." : report.dryRun ? "Valid. Nothing was written (dry run)." : "Imported successfully.") : "Rejected. The database was not changed."}</b>
            {report.errors.length > 0 && <ul>{report.errors.slice(0, 30).map((e, i) => <li key={i}>{e}</li>)}</ul>}
            {Object.keys(report.counts).length > 0 && (
              <p style={{ marginTop: 6 }}>{Object.entries(report.counts).map(([k, c]) => `${k}: ${c.inserted} new${c.skipped ? `, ${c.skipped} skipped` : ""}`).join(" · ")}</p>
            )}
            {report.warnings.length > 0 && <ul>{report.warnings.slice(0, 20).map((w, i) => <li key={i}>⚠ {w}</li>)}</ul>}
          </div>
        )}
      </div>
    </Modal>
  );
}
