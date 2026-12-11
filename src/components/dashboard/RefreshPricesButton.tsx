"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api } from "@/lib/api-client";
import { CloseIcon, RefreshIcon } from "../Icons";

interface RefreshResult {
  ok: boolean;
  checked: string[];
  skipped: { ticker: string; reason: string }[];
  fxCurrencies: string[];
  warnings: string[];
  errors: string[];
  counts: Record<string, { inserted: number; skipped: number }>;
}

export interface RefreshNoticeData {
  kind: "info" | "error";
  summary: string;
  details: string[];
}

function toNotice(r: RefreshResult): RefreshNoticeData {
  const n = (k: string) => r.counts[k]?.inserted ?? 0;
  const total = n("quotes") + n("historicalPrices") + n("fxRates");
  const notUpdated = r.skipped.length ? ` · ${r.skipped.length} not updated` : "";
  const summary = !r.ok
    ? `Price refresh failed${r.errors.length ? ": database unchanged" : ""}.`
    : total === 0
      ? `Prices are up to date — nothing new since the last refresh${notUpdated}.`
      : `Prices refreshed: ${n("quotes")} new prices, ${n("historicalPrices")} daily closes, ${n("fxRates")} FX rates${notUpdated}.`;
  // The "nothing was imported" note only repeats the summary.
  const details = [...r.errors, ...r.warnings.filter((w) => !w.startsWith("No new prices or FX rates"))];
  return { kind: r.ok ? "info" : "error", summary, details };
}

/**
 * Fetches current prices and FX rates from public market-data sources (Nasdaq, Nasdaq Nordic,
 * Norges Bank) on the local server and reloads the dashboard. No AI is involved.
 * The outcome is handed to the parent, which shows it full width under the header row.
 */
export function RefreshPricesButton({ onResult }: { onResult: (notice: RefreshNoticeData | null) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reloading, startReload] = useTransition();

  async function refresh() {
    setBusy(true);
    onResult(null);
    const res = await api<RefreshResult>("/api/market-data/refresh", { method: "POST" });
    setBusy(false);
    if (!res.data) {
      onResult({ kind: "error", summary: res.errors.join("; ") || "Price refresh failed.", details: [] });
      return;
    }
    onResult(toNotice(res.data));
    if (res.data.ok) startReload(() => router.refresh());
  }

  const working = busy || reloading;
  return (
    <button type="button" className="icon-button" onClick={() => void refresh()} disabled={working} aria-busy={working} data-testid="refresh-prices" title="Fetch the latest prices (Nasdaq, Nasdaq Nordic) and NOK exchange rates (Norges Bank)">
      <RefreshIcon spinning={working} />
      <span>{busy ? "Refreshing…" : reloading ? "Updating…" : "Refresh prices"}</span>
    </button>
  );
}

export function RefreshNotice({ notice, onDismiss }: { notice: RefreshNoticeData; onDismiss: () => void }) {
  return (
    <div className={`notice ${notice.kind} refresh-result`} role={notice.kind === "error" ? "alert" : "status"} data-testid="refresh-result">
      <div className="refresh-text">
        {notice.summary}
        {notice.details.length > 0 && (
          <details>
            <summary>Details ({notice.details.length})</summary>
            <ul>
              {notice.details.map((d, i) => <li key={i}>{d}</li>)}
            </ul>
          </details>
        )}
      </div>
      <button type="button" className="dismiss" onClick={onDismiss} aria-label="Dismiss message" title="Dismiss">
        <CloseIcon />
      </button>
    </div>
  );
}
