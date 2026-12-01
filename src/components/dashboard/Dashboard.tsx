"use client";

import { useCallback, useEffect, useState } from "react";
import type { Views } from "@/lib/types";
import { fmtDateTime } from "@/lib/format";
import type { Scope } from "@/lib/validation";
import { Metrics } from "./Metrics";
import { ValueChart } from "./ValueChart";
import { AllocationCard } from "./AllocationCard";
import { PortfolioTable, type Filter } from "./PortfolioTable";
import { YearlyReturns } from "./YearlyReturns";
import { AccountsCard } from "./AccountsCard";
import { Briefing } from "./Briefing";
import { NewsCard, EventsCard } from "./NewsEvents";
import { DetailModal } from "./DetailModal";
import { ExportModal } from "./ExportModal";

const SCOPES: { id: Scope; label: string }[] = [
  { id: "darius", label: "Darius" },
  { id: "rona", label: "Rona" },
  { id: "family", label: "Family" },
];
const STORAGE_KEY = "familyfolio.scope";

function persistScope(scope: Scope) {
  try {
    localStorage.setItem(STORAGE_KEY, scope);
  } catch {
    /* storage unavailable */
  }
  document.cookie = `ff_scope=${scope}; path=/; max-age=31536000; samesite=strict`;
}

export function Dashboard({ views, lastUpdated, initialScope }: { views: Views; lastUpdated: string | null; initialScope: Scope }) {
  const [scope, setScope] = useState<Scope>(initialScope);
  const [filter, setFilter] = useState<Filter>("Active");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  // Selected account per portfolio; "" = all accounts.
  const [accountByScope, setAccountByScope] = useState<Partial<Record<Scope, string>>>({});

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Scope | null;
      if (stored && stored !== initialScope && SCOPES.some((s) => s.id === stored)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a locally remembered preference after hydration
        setScope(stored);
        persistScope(stored);
      }
    } catch {
      /* storage unavailable */
    }
  }, [initialScope]);

  const select = (s: Scope) => {
    setScope(s);
    persistScope(s);
  };

  const sv = views[scope];
  const accountId = accountByScope[scope] ?? "";
  const view = (accountId && sv.byAccount[accountId]) || sv.all;
  const options = sv.all.accountOptions;
  const name = SCOPES.find((s) => s.id === scope)!.label;
  const viewKey = `${scope}:${view.accountId ?? "all"}`;
  const closeDetail = useCallback(() => setDetailId(null), []);
  const closeExport = useCallback(() => setExportOpen(false), []);

  return (
    <main className="main">
      <nav className="portfolio-nav" aria-label="Select portfolio">
        <div className="tabs" role="group" aria-label="Select portfolio">
          {SCOPES.map((s) => (
            <button key={s.id} type="button" className={s.id === scope ? "active" : ""} aria-pressed={s.id === scope} onClick={() => select(s.id)} data-testid={`tab-${s.id}`}>
              {s.label}
            </button>
          ))}
        </div>
      </nav>

      <div className="top">
        <div className="top-left">
          {options.length > 1 && (
            <label className="account-select">
              <span>Account</span>
              <select value={view.accountId ?? ""} onChange={(e) => setAccountByScope((m) => ({ ...m, [scope]: e.target.value }))} data-testid="account-select">
                <option value="">All accounts</option>
                {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </label>
          )}
          <h2 className="sr-only" data-testid="scope-title">{view.title}</h2>
          <p className="muted" style={{ fontSize: 12 }} data-testid="last-updated">
            Market data last updated: {lastUpdated ? fmtDateTime(lastUpdated) : "never"}
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => setExportOpen(true)} data-testid="export-button">↓ Export PDF</button>
        </div>
      </div>

      {view.ledgerError && (
        <div className="notice error" role="alert">Ledger inconsistency detected: {view.ledgerError}. Values are not shown until it is corrected.</div>
      )}

      <Metrics view={view} />

      <section className="grid middle">
        <ValueChart view={view} />
        <AllocationCard view={view} />
      </section>

      <PortfolioTable view={view} filter={filter} onFilter={setFilter} onOpen={setDetailId} />
      <AccountsCard key={`acc-${viewKey}`} view={view} />
      <YearlyReturns key={viewKey} view={view} />
      <Briefing view={view} />

      <section className="grid lower">
        <NewsCard news={view.news} />
        <EventsCard events={view.events} />
      </section>

      <DetailModal instrumentId={detailId} scope={scope} onClose={closeDetail} />
      <ExportModal open={exportOpen} onClose={closeExport} scope={scope} name={name} accountId={view.accountId} accountName={view.accountName} />
    </main>
  );
}
