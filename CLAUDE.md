# Context
- Claude Code: https://code.claude.com/docs/en/overview.md
- Plugins and mods: https://code.claude.com/docs/en/plugins/overview.md
- CLI reference: https://code.claude.com/docs/en/cli-reference.md
- MCP Inspector CLI: https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/cli.md
- MCP specification: https://modelcontextprotocol.io/specification/2026-07-28.md

# Commits
Only signed commits.

# docs: one home per fact
- New or changed tool, parameter, slash command, /config option → README.md
- What a built-in tool accepts and answers on `abap:` paths, option by option → docs/reference.md
- Session state, permissions, what the model is told, a principle → SOUL.md
- Hooks, sidecar, caching, evidence, locks → docs/architecture.md
- Development, smoke test, CI → CONTRIBUTING.md
- Plans and briefs stay local and untracked; git history and PRs record what landed
Update the doc in the same commit as the code. Link instead of copying. test/docs.spec.ts checks the mechanical part.

# Fictive ABAP systems
Tests, fixtures, docs and commit messages name fictive destinations and system IDs only (`A4H_000_USER_EN`, `DEV_001_USER_EN`, `SBX`), never ones from a real landscape. `A4H` is the system ID of SAP's ABAP developer trial, the usual stand-in among ABAP developers, so `A4H_…` destinations are fine. `claude plugin test` regenerates `.claude-plugin/types/` from the connected adt-dev, which can pull in real IDs: don't commit those changes.
