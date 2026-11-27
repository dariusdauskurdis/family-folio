# CLAUDE.md

Read and follow **[AGENTS.md](AGENTS.md)** — it holds all shared rules for this repository
(research vs development requests, privacy, provenance, the research import workflow).

Task instructions are in [`instructions/`](instructions/). For a complete research update use
[`instructions/full-update.md`](instructions/full-update.md).

Claude Code specifics:
- Use your web search/fetch tools only for public company identifiers; never paste the exported
  context or any holdings into a search query or external tool.
- If no web tool is available in this session, say so and stop instead of producing an empty or
  invented bundle.
- Set `"agent": "claude-code"` in bundles; set `model` only if you know the exact model ID.
