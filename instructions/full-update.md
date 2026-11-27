# Full research update

Shared rules: [AGENTS.md](../AGENTS.md). Example request:

> Read AGENTS.md and instructions/full-update.md. Export current research context, update shared
> prices/FX/news/events for unique active instruments, research material changes, prepare separate
> Darius and Rona analyses and combined Family analysis, validate and import the bundle. Do not
> change transactions. Report unavailable data and sources.

## Steps
1. **Check tools.** Confirm you have web access. If not, tell the user and stop — do not produce an
   empty or invented bundle.
2. **Export context.** `npm run research:export` → read `data/research-staging/context.json` only.
3. **Prices & FX** — [update-prices.md](update-prices.md). Each unique instrument once, even if both people hold it.
4. **News** — [update-news.md](update-news.md). **Events** — [update-events.md](update-events.md).
5. **Company research** for instruments with material news — [analyze-company.md](analyze-company.md).
6. **Analyses** — Darius and Rona separately ([analyze-portfolio.md](analyze-portfolio.md)), then
   Family once ([analyze-family.md](analyze-family.md)). Skip a person with no active holdings and say so.
7. **Write one bundle** to `data/research-staging/<runId>.json` with `schemaVersion: 1`, `runId`,
   `agent`, `model` (or null), `generatedAt`, and all sections. Collect every cited URL in `sources[]`.
8. **Validate:** `npm run research:validate -- data/research-staging/<runId>.json`. Fix all errors.
   Review warnings (e.g. fingerprint mismatch means transactions changed — re-export and redo analyses).
9. **Import:** `npm run research:import -- data/research-staging/<runId>.json`.
10. **Report:** counts imported, unavailable data and why, sources, warnings, stale items. Ask the user to
    reload the dashboard.

## If something fails
- Partial data is fine: import what you verified; list gaps in `warnings`.
- Import rejected → database unchanged; fix the bundle and retry with the **same** `runId` only if the
  failed run never imported (otherwise use a new `runId`).
- Never edit the SQLite database, migrations or application code during this task.
