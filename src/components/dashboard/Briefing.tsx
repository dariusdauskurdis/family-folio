"use client";

import { useState } from "react";
import type { AnalysisView, DashboardView } from "@/lib/services/dashboard-data";
import { actionBadgeClass, fmtDate, fmtDateTime, pct } from "@/lib/format";

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <h3>{title}</h3>
      <ul>{items.map((i, k) => <li key={k}>{i}</li>)}</ul>
    </div>
  );
}

export function SourceLinks({ ids, analysis }: { ids: string[]; analysis: Pick<AnalysisView, "sources"> }) {
  const found = ids.map((id) => analysis.sources.find((s) => s.key === id)).filter(Boolean);
  if (!found.length) return null;
  return (
    <>
      {" "}
      {found.map((s) => (
        <a key={s!.key} href={s!.url} target="_blank" rel="noopener noreferrer" title={s!.title ?? s!.url}>[{s!.publisher ?? new URL(s!.url).hostname}]</a>
      ))}
    </>
  );
}

export function Briefing({ view }: { view: DashboardView }) {
  const [expanded, setExpanded] = useState(false);
  const a = view.briefing.analysis;
  const le = view.briefing.largestExposure;
  return (
    <section className="card briefing" data-testid="briefing">
      <div className="heading">
        <h2>Investment briefing</h2>
        {a && (
          <button type="button" style={{ padding: "5px 10px", fontSize: 12 }} aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
            {expanded ? "Hide details" : "Evidence, risks & alternatives"}
          </button>
        )}
      </div>
      {a?.stale && (
        <div className="notice" role="note">⚠ Stale analysis: {a.staleReasons.join(" ")} Run a new research update for this portfolio.</div>
      )}
      <div className="brief-grid">
        <div className="item">
          {a ? (
            <>
              <span className={actionBadgeClass(a.body.action)}>{a.body.action.replace("_", " ")}</span>
              <p>{a.body.summary}</p>
            </>
          ) : (
            <>
              <span className="badge muted">NO ANALYSIS</span>
              <p>No {view.scope === "family" ? "combined family" : "personal"} analysis has been imported yet. No recommendation is shown until one exists.</p>
            </>
          )}
        </div>
        <div className="item">
          <h3>Largest exposure</h3>
          <p>
            {le ? `${le.name} (${le.ticker}) · ${pct(le.pct, { digits: 1 })} of priced value` : view.metrics.activeCount ? "Unknown — no current prices." : "No holdings."}
            {a?.body.largestExposureNote ? ` · ${a.body.largestExposureNote}` : ""}
          </p>
        </div>
        <div className="item">
          <h3>Next action</h3>
          <p>{a ? a.body.nextAction : "Run a research update (Update shared data) to prepare an analysis. Verify prices and official announcements before making decisions."}</p>
        </div>
      </div>
      {a && expanded && (
        <div className="brief-details" data-testid="briefing-details">
          {a.body.facts.length > 0 && (
            <div>
              <h3>Evidence (facts)</h3>
              <ul>{a.body.facts.map((f, i) => <li key={i}>{f.statement}<SourceLinks ids={f.sourceIds} analysis={a} /></li>)}</ul>
            </div>
          )}
          <List title="Interpretation" items={a.body.interpretations} />
          <List title="Scenarios" items={a.body.scenarios} />
          <List title="Counterarguments" items={a.body.counterarguments} />
          <List title="Risks" items={a.body.risks} />
          <List title="Catalysts" items={a.body.catalysts} />
          <List title="Alternatives" items={a.body.alternatives} />
          <List title="Assumptions" items={a.body.assumptions} />
          <List title="Invalidation conditions" items={a.body.invalidationConditions} />
          <List title="Data limitations" items={a.body.dataLimitations} />
        </div>
      )}
      {a && (
        <div className="brief-meta">
          <span>As of {fmtDateTime(a.asOf)}</span>
          <span>Horizon {a.horizon}</span>
          <span>Next review {fmtDate(a.body.nextReviewDate)}</span>
          <span>Prepared by {a.agent}{a.model ? ` (${a.model})` : ""}</span>
          <span>Decision support only — not a guarantee or tax advice.</span>
        </div>
      )}
    </section>
  );
}
