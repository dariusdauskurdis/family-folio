# Analyze a personal portfolio (Darius or Rona)

Shared rules: [AGENTS.md](../AGENTS.md). Run once per person. Darius and Rona get **separate**
analyses; never reuse one for the other.

## Input
`context.json` → `portfolios.darius` / `portfolios.rona`: `transactionFingerprint`, positions with
`weightPctOfPriced` and `unrealizedPct`, `unpricedTickers`, optional `preferences`
(goals, horizon, risk notes — may be empty). Shared company research and news you collected.

## Output
One `portfolioAnalyses[]` entry: `id`, `scope` (`darius` | `rona`), `asOf`,
`transactionFingerprint` (copied exactly), `horizon` (e.g. `12 months`), `sourceIds[]`, and `analysis`:

| Field | Content |
|---|---|
| `action` | `BUY` `SELL` `HOLD` `WAIT` `REDUCE` `INCREASE` `REVIEW` or `NO_DATA` |
| `summary` | 2–4 sentences |
| `nextAction` | one concrete, verifiable next step |
| `largestExposureNote` | optional comment on the largest position |
| `facts[]` | `{statement, sourceIds[]}` |
| `interpretations[]`, `scenarios[]`, `counterarguments[]`, `risks[]`, `catalysts[]`, `alternatives[]`, `assumptions[]`, `invalidationConditions[]`, `dataLimitations[]` | short strings |
| `nextReviewDate` | YYYY-MM-DD |

Optionally `recommendations[]` per instrument: `id`, `scope`, `instrument`, `action`, `rationale`,
`horizon`, `referencePrice` + `referenceCurrency` + `referenceQuoteAt` (from the quote you imported),
`invalidationConditions[]`, `analysisId`. Recommendations are immutable history.

## Rules
- Consider concentration, sector/country/currency exposure, horizon, fees and tax uncertainty.
- Do not infer risk tolerance, available cash or goals; if `preferences` is empty, list that in
  `assumptions` and `dataLimitations`, and avoid precise allocation advice.
- If key prices are missing (`unpricedTickers`), prefer `REVIEW` or `NO_DATA` and say why.
- No invented confidence levels or promised returns. This is decision support.
