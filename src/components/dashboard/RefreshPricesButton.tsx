"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api } from "@/lib/api-client";

interface RefreshResult {
  ok: boolean;
  checked: string[];
  skipped: { ticker: string; reason: string }[];
  fxCurrencies: string[];
  warnings: string[];
  errors: string[];
  counts: Record<string, { inserted: number; skipped: number }>;
}

/**
 * Fetches current prices and FX rates from public market-data sources (Nasdaq, Nasdaq Nordic,
 * Norges Bank) on the local server and reloads the dashboard. No AI is involved.
 */
export function RefreshPricesButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reloading, startReload] = useTransition();
  const [result, setResult] = useState<{ kind: "info" | "error"; summary: string; details: string[] } | null>(null);

  async function refresh() {
    setBusy(true);
    setResult(null);
    const res = await api<RefreshResult>("/api/market-data/refresh", { method: "POST" });
    setBusy(false);
    if (!res.data) {
      setResult({ kind: "error", summary: res.errors.join("; ") || "Price refresh failed.", details: [] });
      return;
    }
    const r = res.data;
    const n = (k: string) => r.counts[k]?.inserted ?? 0;
    const parts = [`${n("quotes")} new prices`, `${n("historicalPrices")} daily closes`, `${n("fxRates")} FX rates`];
    const summary = r.ok
      ? `Prices refreshed: ${parts.join(", ")}${r.skipped.length ? ` · ${r.skipped.length} not updated` : ""}.`
      : `Price refresh failed${r.errors.length ? ": database unchanged" : ""}.`;
    setResult({ kind: r.ok ? "info" : "error", summary, details: [...r.errors, ...r.warnings] });
    if (r.ok) startReload(() => router.refresh());
  }

  const working = busy || reloading;
  return (
    <>
      <button type="button" onClick={() => void refresh()} disabled={working} data-testid="refresh-prices" title="Fetch the latest prices (Nasdaq, Nasdaq Nordic) and NOK exchange rates (Norges Bank)">
        {busy ? "Refreshing…" : reloading ? "Updating…" : "↻ Refresh prices"}
      </button>
      {result && (
        <div className={`notice ${result.kind} export-error`} role={result.kind === "error" ? "alert" : "status"} data-testid="refresh-result">
          {result.summary}
          {result.details.length > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary>Details ({result.details.length})</summary>
              <ul style={{ margin: "6px 0 0 18px" }}>
                {result.details.map((d, i) => <li key={i}>{d}</li>)}
              </ul>
            </details>
          )}
          {" "}
          <button type="button" className="link" onClick={() => setResult(null)} aria-label="Dismiss" style={{ padding: "0 4px", border: 0, background: "transparent" }}>×</button>
        </div>
      )}
    </>
  );
}
