# Update upcoming events

Shared rules: [AGENTS.md](../AGENTS.md).

## Output: `events[]`
`id`, `instrument {ticker, mic}` or `null` for macro, `type`
(`earnings` | `dividend` | `agm` | `investor_day` | `product` | `regulatory` | `macro` | `other`),
`title`, `date` (YYYY-MM-DD), optional `time` (HH:MM) **with** `timezone` (IANA, e.g. `America/New_York`),
`status` (`confirmed` only if the company/exchange has announced it; otherwise `estimated`),
`sourceUrl`, optional `relevance`, `retrievedAt`.

## Rules
- Prefer the company's IR calendar or exchange announcements. Estimated dates from aggregators
  must be marked `estimated`.
- Cover the next 90 days for active instruments plus key macro events (Norges Bank rate
  decisions, US Fed, CPI) that affect the portfolio's currencies.
- Never guess a time; omit `time` if not announced.
- History is preserved: past events stay in the database; newer estimates supersede older
  estimates for the same company and event type in the dashboard.
