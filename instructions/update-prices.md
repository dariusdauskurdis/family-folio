# Update prices and FX

Shared rules: [AGENTS.md](../AGENTS.md). This task updates **shared** market data only.

## Step 0 — automatic refresh
Run `npm run prices:refresh` first (same as the dashboard's "Refresh prices" button). It imports
prices, daily closes and Norges Bank FX for US and Nasdaq Nordic listings without AI. Then research
only what it reports as not updated (unsupported markets, suspected splits, source errors).

## Input
`data/research-staging/context.json` from `npm run research:export`:
- `instruments[]` — active instruments (ticker, MIC, currency, ISIN, `latestQuote`, `latestDailyClose`, `firstTransactionDate`)
- `fx[]` — foreign currencies needing NOK rates and the latest stored date

## Output sections
- `quotes[]` — latest available price per instrument. Required: `instrument {ticker, mic}`, `price`,
  `currency` (= instrument currency), `marketTimestamp`, `retrievedAt`, `provider`, `sourceUrl`,
  `quoteType`, `session`, `delayMinutes` (if known).
- `historicalPrices[]` — raw daily closes (`adjustment: "none"`) from the day after
  `latestDailyClose` (or from `firstTransactionDate` if null) up to the last completed session.
  OHLC/volume optional. One entry per instrument with `bars[]`.
- `fxRates[]` — NOK per unit for each currency in `fx[]`, one observation per business day over
  the same period (Norges Bank publishes business-day rates). `nokPerUnit`, `date`, `provider`, `sourceUrl`.
- `sources[]` / `warnings[]` as needed.

## Rules
- Do not copy prices from memory. If you cannot reach a source, leave the instrument out and add a warning.
- Do not convert currencies yourself; import native prices and FX separately.
- Do not use split- or dividend-adjusted series for `adjustment: "none"`. If a split occurred,
  stop and report it — splits are not supported yet.
- Weekend/holiday dates must not appear as bars.
- Check plausibility: compare with `latestQuote`; a move over ±30 % needs a second source or a warning.

## Commands
```bash
npm run research:export
npm run research:validate -- data/research-staging/<runId>.json
npm run research:import   -- data/research-staging/<runId>.json
```
Errors: fix and re-validate. Newer stored observations are never overwritten by older ones.
