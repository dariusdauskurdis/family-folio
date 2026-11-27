# Fixtures — fictional data only

Everything in this folder is **fictional**. Company names, tickers, prices, news and sources
(`example.com`) are invented for tests and the opt-in demo database. Never import these files
into the production database (`data/familyfolio.sqlite`).

- `research-bundle.sample.json` — a valid research bundle (schema v1) showing every section.
- `demo.ts` — instruments, transactions and deterministic price bars used by `npm run demo:seed`,
  which writes only to `data/demo.sqlite`.
