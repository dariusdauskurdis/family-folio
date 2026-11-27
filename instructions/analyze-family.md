# Analyze the combined Family portfolio

Shared rules: [AGENTS.md](../AGENTS.md). Produce exactly **one** `portfolioAnalyses[]` entry with
`scope: "family"` using `portfolios.family` from the context (copy its `transactionFingerprint`).
Structure is identical to [analyze-portfolio.md](analyze-portfolio.md).

The Family analysis is **not an average of the personal analyses**. Focus on what only the combined
view shows:
- overlapping holdings (`heldBy` lists both) and the resulting combined concentration;
- household-level sector, country and currency exposure (NOK vs foreign);
- whether the two portfolios diversify or duplicate each other;
- household-level risks (e.g. both exposed to one theme).

Personal circumstances (tax, account types, cash) are unknown unless stated; record that under
`assumptions`. Family-scope `recommendations[]` are allowed but must not prescribe who should trade.
