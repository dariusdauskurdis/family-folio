"use client";

import { useCallback, useEffect, useState } from "react";
import type { SharedData, Views } from "@/lib/types";
import type { Scope } from "@/lib/validation";
import type { TransactionView } from "@/lib/services/dashboard-data";
import { Metrics } from "./Metrics";
import { ValueChart } from "./ValueChart";
import { AllocationCard } from "./AllocationCard";
import { PortfolioTable, type Filter } from "./PortfolioTable";
import { Briefing } from "./Briefing";
import { NewsCard, EventsCard } from "./NewsEvents";
import { TransactionModal } from "./TransactionModal";
import { DetailModal } from "./DetailModal";
import { UpdateModal } from "./UpdateModal";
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

export function Dashboard({ views, shared, initialScope }: { views: Views; shared: SharedData; initialScope: Scope }) {
  const [scope, setScope] = useState<Scope>(initialScope);
  const [filter, setFilter] = useState<Filter>("Active");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailVersion, setDetailVersion] = useState(0);
  const [txModal, setTxModal] = useState<{ open: boolean; editing: TransactionView | null; instrumentId?: string }>({ open: false, editing: null });
  const [updateOpen, setUpdateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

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

  const view = views[scope];
  const personal = scope !== "family";
  const name = SCOPES.find((s) => s.id === scope)!.label;
  const closeDetail = useCallback(() => setDetailId(null), []);
  const closeTx = useCallback(() => setTxModal({ open: false, editing: null }), []);
  const closeUpdate = useCallback(() => setUpdateOpen(false), []);
  const closeExport = useCallback(() => setExportOpen(false), []);

  return (
    <main className="main">
      <nav className="portfolio-nav" aria-label="Select portfolio">
        <div className="label" id="portfolio-label">SELECT PORTFOLIO</div>
        <div className="tabs" role="group" aria-labelledby="portfolio-label">
          {SCOPES.map((s) => (
            <button key={s.id} type="button" className={s.id === scope ? "active" : ""} aria-pressed={s.id === scope} onClick={() => select(s.id)} data-testid={`tab-${s.id}`}>
              {s.label}
            </button>
          ))}
        </div>
      </nav>

      <div className="top">
        <div>
          <h2 style={{ fontSize: 25 }} data-testid="scope-title">{view.title}</h2>
          <p className="muted" style={{ marginTop: 5 }}>{view.description}</p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => setUpdateOpen(true)}>↻ Update shared data</button>
          {personal && (
            <button type="button" className="primary" onClick={() => setTxModal({ open: true, editing: null })} data-testid="add-transaction">
              ＋ Add transaction · {name}
            </button>
          )}
          <button type="button" onClick={() => setExportOpen(true)} data-testid="export-button">↓ Export {name} PDF</button>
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
      <Briefing view={view} />

      <section className="grid lower">
        <NewsCard news={view.news} />
        <EventsCard events={view.events} />
      </section>

      <DetailModal
        instrumentId={detailId}
        scope={scope}
        version={detailVersion}
        onClose={closeDetail}
        onEdit={(tx) => setTxModal({ open: true, editing: tx })}
        onChanged={() => setDetailVersion((v) => v + 1)}
        onAdd={(instrumentId) => setTxModal({ open: true, editing: null, instrumentId })}
      />
      {personal && (
        <TransactionModal
          open={txModal.open}
          profileId={scope}
          profileName={name}
          shared={shared}
          editing={txModal.editing}
          presetInstrumentId={txModal.instrumentId}
          onClose={closeTx}
          onSaved={() => setDetailVersion((v) => v + 1)}
        />
      )}
      <UpdateModal open={updateOpen} onClose={closeUpdate} status={shared.status} />
      <ExportModal open={exportOpen} onClose={closeExport} scope={scope} name={name} />
    </main>
  );
}
