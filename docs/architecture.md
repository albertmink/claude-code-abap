# How it works

For people working on the mod. What it does for the user and the model is in
[SOUL.md](../SOUL.md); tools and options are in the [README](../README.md), each tool option by option in [reference.md](reference.md).

```text
Claude ─ Read/Grep/Glob/Edit/Write/LSP {abap:…} ─► mod: tool.call / tool.run hook
          ├─ Read, Grep, Glob, Edit, Write, LSP documentSymbol (classes, interfaces), workspaceSymbol ─► $.mcp.call(<adtServer>, …) ─► SAP
          ├─ LSP definition, hover, references, documentSymbol (other ABAP sources); Grep across objects; run ─► sidecar ($.process.open) ─► private ADT LS ─► SAP
          └─ local path ─► next(e): the normal built-in tool, unchanged
```

- **`tool.call` answers the call itself.** For a path containing `abap:` the
  hook returns the result in the built-in tool's own shape (a text file, a
  structured patch, ripgrep output, LSP locations) and never calls `next`.
  Write, `run` and transport creation are answered at `tool.run` instead, after
  the permission check.
- **`$.mcp.call`** reaches the ADT MCP server (the `adtServer` option, `adtServer()`
  in `src/mod/state.ts`, default `adt-dev`) over Claude Code's own connection and
  credentials. Claude Code persists large MCP results to a file and passes only a
  notice without `structuredContent`: a `<persisted-output>` preview, or, past the
  MCP token limit, `Error: result (… characters) exceeds maximum allowed tokens.
  Output has been saved to <path>.` (any source over about 100,000 characters,
  since a source comes in one call: `SAFF_GENERATOR`'s 4,900 lines are past it).
  The mod reads the saved file back in both cases (`src/adt/source.ts`).
  Each call is also a `tool.call` of `mcp__<server>__<tool>`, which reaches the
  mod's own adt-guard hook: the guard lets the mod's calls (`next.origin.plugin`
  `abap`) through without waiting for the session, whose start makes such a
  call. A model's call whose destination check throws or overruns its budget
  is denied by the guard's `.catch`, not let through to the destination it names.
  A listing made before the server connects is empty and isn't kept.
  The menu keeps `/abap-destination`'s argument hint for the session, so a
  listing that would name other destinations re-describes the command
  (`$.ui.invalidate('command.describe')`).
- **Fetching source:** `fullSource` asks for the whole file in one call. Only an
  object over ADT's cap (about 1 MB per response, `RANGE_TOO_LARGE`) is paged, at
  2,000 lines, halving a page that is still too large. Each fetch for Read, Grep and
  LSP also downloads the ACTIVE version, in parallel, to say whether the saved source
  is active. The one exception: when the saved text has the hash last found equal
  to the active one, it is still active. The active version changes only when a
  saved version is activated, and saving it changes the saved text first. Those
  hashes outlive the source TTL. Neither `read_file` nor `list_file_uris` returns a
  timestamp or ETag, so the source itself can't be checked for freshness without
  downloading it.
- **The sidecar** (`sidecar/main.ts`) starts on the first LSP, repository Grep, Edit/Write check or `run` request.
  It runs the `adt-ls` of the installed ADT for VS Code the contract targets
  (`sapse.adt-vscode-1.2.1*`), else the newest one; `adtLsBinary` overrides.
  It relays newline-delimited JSON on stdio to a private ADT LS, which only speaks
  `--socket`/`--pipe`. It opens each document from the fetched source in memory
  (`didOpen` → request → `didClose`). Before an ABAP hover it asks for semantic
  tokens, because ADT answers a hover only for tokens in its per-document cache.
  Nothing is written to disk. Each ADT start
  gets a private folder under the plugin data folder (`~/.claude/plugins/data/…/adt/adt-*`)
  with `server.log` and `sidecar.log`. A clean shutdown deletes it; a failed start or
  an ADT crash keeps it (error messages point at its `server.log`), and folders
  older than 24 hours are removed when the next instance starts. A request has a
  5-minute deadline and honours an abort; `run` has no deadline.
- **Check after a save** (`afterSave` in `src/operations.ts`): adt-dev's `abap_object_check` of
  the whole object, never the sidecar. The save holds its URI's lock until the check answers, so a
  check queued behind the sidecar's one-at-a-time searches (25-149 s on a test system) would outlast the
  engine's 40 s `tool.call` budget: the Edit reports "interrupted" although it saved, and Reads of
  that object wait on the lock (a test system, 2026-12-21). On ADT 1.2.1 the check reports errors only.
- **Repository Grep** (`path` `abap:`): ADT 1.2.1's MCP server has no text search,
  but its LS does: the sidecar's `sourceSearch` op sends `adtLs/repository/sourceSearch`
  (`searchString`, `searchProperties` such as `#package:SEOK #type:clas #object:A,B`)
  and gets `{ locations, messages, hasMore }`: 0-based ranges, no line text. One
  search per literal term, then the first 40 hit files are fetched 8 at a time and
  grepped like one object (`src/core/repo-grep.ts`, `repositoryGrep` in
  `src/operations.ts`); plain identifiers in files_with_matches/count skip the fetch.
  Measured on a test system (2026-12-21): 2-25 s warm per term, one type-filtered whole-system
  search 102 s (the sidecar gives it 270 s). `maxResults` is ignored and `hasMore`
  stays false even when a page was cut (`cl_abap_typedescr`: 43 files over all
  types, 32 for classes alone), so 30+ objects in a result are reported as probably
  incomplete.
- **Edit evidence** (`src/core/evidence.ts`): per object, a SHA-256 of the full
  source it was shown from plus the shown line ranges. That's stricter and much
  simpler than tracking individual windows. It's a preflight check, not an
  atomic compare-and-swap. Edit always fetches fresh source for its evidence check,
  not from the cache.
- **Locks** (`src/core/locks.ts`): one queue per object URI for saves, also taken
  by a cache miss that fetches and stores that URI; one queue per sidecar for
  language-server requests. Cache hits take no lock unless that URI's save is
  under way.
- **Session cache** (`src/core/cache.ts`): name shorthands → URIs, and per main
  file the object's other files for the session: a class's includes and a function
  group's source files (main program, function modules, includes, from
  `abap_object_list_file_uris`; ADT lists every include, empty ones too, so the
  list doesn't change with the source); full sources for 30 s; per URI the hash
  last found active (see Fetching source). Edit never reads from it.
- **Function group Grep**: `abap:<GROUP>.FUGR` resolves to the main program
  (`sapl<group>`, `INCLUDE` lines only), so Grep lists the group's files and
  fetches their sources 8 at a time (SEOK: 120 files), then renders them as
  repository Grep renders fetched files.
- **State** (`src/mod/state.ts`): everything a hook remembers lives in one
  `ModState` created by `register()`. The chosen destination, the inactive set and
  the last `abapSession` block are written to `$.state` with `lasts: "transcript"`
  (`src/mod/kept.ts`).
- **`tool.describe`** adds a short `abap:` section to each tool's description
  (`src/core/guidance.ts`). The placeholder `lspServers` entry in `plugin.json`
  makes the LSP tool appear; it never receives remote requests.
- **`tool.offer`** hides the ADT MCP server's raw source tools from every model; the mod's
  own `$.mcp.call` to them is unaffected (`src/mod/adt-guard.ts`).
- **ADT contract** (`src/core/contract.ts`, `src/mod/contract.ts`): the ADT MCP
  server's tools the mod calls, checked by name. `$.mcp.connect` says whether the
  server is connected (it never dials), `$.tool.list()` what it offers. A deny rule also
  takes a tool out of that list but not out of `$.mcp.call`'s reach, so a tool
  the engine's `rules` state denies counts as hidden, not missing. A connected
  result is kept in `ModState`; `/abap-status` checks afresh. The `Welcome`
  render adds a dim line under the logo only when tools are missing or no server of
  the configured name is in the session; the server often connects after the logo is drawn, so the first `prompt.context` checks
  again and invalidates `ui.render`.
  **A misnamed server**: `$.mcp.connect` answers `reason: 'unlisted'` for a name `/mcp`
  doesn't list. That answer is final (waiting won't fix it), so unlike the other
  refusals it reaches the logo line and the `abapSession` block, not only
  `/abap-status`. It is never kept: a corrected option is seen on the next check.
  The candidates it names are the servers whose `mcp__<server>__abap_destination_list`
  is in `$.tool.list()`, in that tool-name spelling, which `$.mcp.call` and so the
  option accept too. They are only named: `adtServer()` never falls back to one.
  An empty destination list asks the same question (`unreachable()`), so
  `/abap-destination` and the session start say "set the server" rather than
  "unknown destination". `test/contract.spec.ts` keeps the list
  equal to the `'abap_*'` names in `src/`, apart from the ones `adt-guard.ts`
  only watches.

The source is always the saved inactive version, with the active version as
fallback. Objects are limited to 8 MiB.
