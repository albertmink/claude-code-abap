# Contributing

How to work on the mod itself. Using it: [README.md](README.md). The rules it follows:
[SOUL.md](SOUL.md). Internals: [docs/architecture.md](docs/architecture.md).

## Development

`scripts/claude-abap` starts Claude Code with the mod loaded from your clone and the
flag Grep and Glob need: `claude --plugin-dir . --allowedTools Grep,Glob`
([why](README.md#why---allowedtools-grepglob)).

```sh
git clone https://github.com/albertmink/claude-code-abap.git && cd claude-code-abap && npm ci
npm run check                                   # typecheck, validate, unit tests, and plugin tests
claude plugin validate .                        # manifest and mod static analysis
claude plugin test                              # mod tests
node --test test/*.spec.ts                      # core and sidecar unit tests
scripts/claude-abap                             # interactive session with the mod loaded from this clone
node scripts/scratch-book.ts                    # redraw docs/img/scratch-book{,-dark}.svg
```

## Smoke test

`npm run smoke` checks the mod against a live ADT MCP server, which the unit tests and the mod tests mock. It starts with the contract, without a model: it finds the ADT MCP server's entry where Claude Code would (local scope, the project's `.mcp.json`, user scope, then enabled plugins; `${VAR}` expanded, headers never printed), asks the server for `tools/list` and fails if any tool the mod calls (`REQUIRED_ADT_TOOLS` in `src/core/contract.ts`) is missing. It prints the server's name and version, and warns when it isn't the one [Requirements](README.md#requirements) names.

Then it runs the checks, each in one real headless Claude Code session with the mod loaded from this repo, at most 4 at a time. A check passes when the tool was called with the expected input, the result is not an error and it has the expected text; the model's own reply isn't looked at. By default every check is read-only: each tool and LSP operation on `abap:` paths, repository and function group Grep, search in plan mode, an `@abap:` mention, and a Write refused because the creation would be recorded in a transport request. The checks are the tables in `scripts/smoke.ts`; `--list` prints them.

`--edit` adds three checks that write on your own `$TMP` class `ZCL_COFFEE`. Two save one line and save the old line back, once after a Read and once after a repository Grep with context. The third saves line 1, then expects an Edit of line 2 without a reread to be refused, because a save leaves only the lines it replaced counting as read, and then reverts line 1. They run one after another after all the others, and never activate anything (every run has `abap_object_activate` disallowed).

It needs a running ADT MCP server that is logged on and a logged-in Claude Code. Every check is one Haiku session (`--model haiku`), so a full run is as many sessions as `--list` prints checks. It prints one `PASS` or `FAIL` line per check (a `FAIL` says why) and exits 1 if the contract or any check failed. `CLAUDE_CODE_ABAP_DESTINATION` picks the destination (default `A4H_001_DEVELOPER_EN`).

```sh
npm run smoke                          # contract, then every read-only check
npm run smoke -- --edit                # also the three Edit checks on ZCL_COFFEE (writes to SAP, then reverts)
npm run smoke -- --only outline        # only the checks whose name contains "outline"
npm run smoke -- --list                # print the check names and stop
npm run smoke -- --server <name>       # the MCP server (default: the mod's adtServer option, else adt-dev; plugin:<plugin>:<server> too)
npm run smoke -- --timeout 120         # seconds per check (default 300)
npm run smoke -- --log /tmp/smoke      # keep each session's stream-json in that folder
```

## CI

`.github/workflows/check.yml` runs on every PR and every push to main, on Node.js 22.18 (the floor) and 24: `npm ci`, `npm run typecheck`, `node --test test/*.spec.ts`, `claude plugin validate .` (the manifest, the hooks module and `.claude-plugin/marketplace.json`) and `claude plugin test`. Actions are pinned to commit SHAs. Dependabot proposes action and npm updates monthly (`.github/dependabot.yml`) and security updates as soon as an alert is raised; `@types/node` stays at the Node.js floor. Neither `claude plugin` command needs a login, so CI uses no secrets. CI installs the npm package `@anthropic-ai/claude-code` at a pinned version.

The mod types in `.claude-plugin/types/` are committed. Claude Code writes them only when a logged-in session loads the mod, so CI can't regenerate them. When Claude Code rewrites them after an update (the first line names the version), commit the new files and bump the pinned CLI version in the workflow to match.
