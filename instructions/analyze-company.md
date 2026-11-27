# Analyze a company (shared research)

Shared rules: [AGENTS.md](../AGENTS.md). Company research is **shared**: one entry per instrument,
independent of who owns it. Do not mention personal positions here.

## Output: `companyResearch[]`
`id`, `instrument`, `asOf`, `summary` (neutral, ≤ 150 words), `evidence[]`
(`{statement, sourceIds[]}` — each statement factual and sourced), `risks[]`, `catalysts[]`, `sourceIds[]`.
Every `sourceIds` entry must exist in the bundle's `sources[]` (`id`, `url`, `title`, `publisher`,
`publishedAt`, `retrievedAt`).

## Rules
- Research only material changes since the last research (`context.json` does not include prior
  research text; check the dashboard detail view if the user shares it).
- Use primary sources first (filings, results releases, IR presentations).
- Separate facts from interpretation; put interpretation in `summary` with hedged wording.
- No price targets or probabilities unless quoted from a named source, and then attribute them.
