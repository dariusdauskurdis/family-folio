# Find opportunities (watchlist ideas)

Shared rules: [AGENTS.md](../AGENTS.md).

Goal: suggest a short list (≤ 5) of instruments worth *researching* that could address gaps or
concentration identified in the analyses. This is idea generation, not advice to buy.

## Output
Report in chat (not in the bundle by default): for each idea — name, ticker, MIC, currency, ISIN,
why it fits (gap it addresses), key risks, and sources. Prefer broad, low-cost diversified funds
or companies in under-represented sectors/regions over speculative picks.

## Importing ideas (only with explicit user approval)
1. Add `registerInstruments[]` (`ticker`, `mic`, `name`, `currency`, optional `sector`, `country`, `isin`).
2. Optional `recommendations[]` with `instrument: null` or the new instrument and action `REVIEW`.
3. Import with `npm run research:import -- <file> --allow-register`.

Never register instruments the user has not approved. Never fabricate tickers or ISINs — verify them
on the exchange or issuer website.
