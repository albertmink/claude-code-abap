# SOUL

**Claude works on an SAP system as if it were a git checkout.**

No local copy, no parallel toolset. `Read`, `Grep`, `Glob`, `Edit`, `Write` and
`LSP` do on `abap:` paths what they do on files. The session holds the small
amount of state that git would hold for a repo.

| git | here |
|---|---|
| the checkout | the **destination** (one SAP system per session) |
| the branch you commit to | the **transport** request |
| what you've looked at | the **shown source** (what Edit may use) |
| the uncommitted diff | the **inactive** set (saved, not activated) |
| `git status` | the `abapSession` block the model gets |
| commit | activation: adt-dev's activate, behind the permission check; the mod never activates |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/scratch-book-dark.svg">
  <img alt="The session's scratch book: /abap-destination, transport, Edit and Write write destination, transport and inactive on the abapSession page Claude reads, which also shows whether you are logged on; activation rubs inactive out; Read, Grep and @abap: write the margin notes Claude never reads. Without the page, Claude guesses the system, learns of a logoff from a failed call, doesn't know where saves are recorded, and says done while changes are still inactive" src="docs/img/scratch-book.svg">
</picture>

A local disk keeps these facts by itself. On SAP the session writes them down, in
its scratch book: the `abapSession` block is the page the model reads, the shown
source and the cache are the mod's own notes.

## Three rules

1. **Native first.** Built-in tools only, with results in their own shapes. The ADT MCP server's raw
   source tools are hidden from every model, so all source access goes through the
   freshness checks below. A failed remote call is refused; it never falls back to a
   local file of that name.
2. **The user decides where and into what.** The model never picks a
   destination or a transport. It asks.
3. **Seen before saved.** Edit only replaces lines the model has seen, from the
   current saved source. Write on an existing object needs a full Read first.
   Saves syntax-check. The mod never activates; the model asks the ADT MCP server to, and the
   permission check decides.

## The four things a session tracks

| State | Set by | Cleared by | Why |
|---|---|---|---|
| **Destination** | first of: named in the session (`/abap-destination`, `mcp__abap__destination`), `/config`, `CLAUDE_CODE_ABAP_DESTINATION`, the first canonical URI or ADT MCP server call, default `A4H` | switching (drops everything below, restarts the LSP) | Every `abap:` path and ADT MCP server call goes there. Calls to another destination are refused. |
| **Transport** | `mcp__abap__transport` or `/config` | `transport=""` | Edit and Write saves are recorded in it. CTS decides whether a creation is recorded at all; recorded ones need **Write objects recorded in transports** on and a request ADT offers. |
| **Shown source** | Read windows, full lines Grep shows (one object, each file of a function group, or the fetched hit files of a Grep across objects; a result from ADT's search locations alone shows none), an `@abap:` mention attached whole | any save to that object, by anyone | SHA-256 of the full source plus the shown line ranges. If the source is stale, the model is told to read again. |
| **Inactive** | every successful Edit or Write | the ADT MCP server's activate, or a Read that finds saved = active | So the model knows what still needs activating. |

The `abapSession` block (destination, transport, inactive) is attached to the
first prompt. It's sent again only after one of those changes. It names the ADT
MCP server and its tool prefix (`mcp__<server>__*`), since that name is the user's
choice. When the server lacks tools the mod calls, the block also names them and
what doesn't work. When no server of the configured name is in the session, it says
so and names the servers that look like ADT. Either way the model tells the user
once, pointing at `/config` where that applies, instead of retrying failed calls.

**One ADT MCP server, the one the user named.** The mod calls only the server in
`/config` → **abap** → **ADT MCP server** (default `adt-dev`), and holds only that
server's calls to the session's destination. It never picks another server, even
one that offers the same tools: a second one may reach another landscape. A
misnamed server is reported, not worked around, and the model is told not to call
another server's `abap_` tools in its place.

## Parallel, except on one object

Claude works in parallel, through several tool calls per turn and through
subagents. Reads, Greps and LSP calls run side by side, so a slow
`findReferences` doesn't hold up anything else.

Calls that touch the **same object** while one of them saves it don't overlap:
they wait in order. That way a Read never returns, or caches, the source from
before an Edit. Edits by others are caught by rule 3's hash check.

## Where it looks native, and where it can't be

Looks native:
- A transcript row names the object (`Read(abap:ZCL_FOO.clas.abap)`); ctrl+o shows the URI.
- A save's syntax check reads like language-server diagnostics (`✘ [Line 17:5] …`).
- `@abap:ZCL_FOO` attaches an object the way `@file` attaches a file.

Can't be:
- **Permissions.** Write, `run`, creating a transport and the ADT MCP server's own tools
  (activate among them) go through the permission check: plan mode refuses them,
  default mode asks, `Write(abap:*)` and `mcp__…` rules apply.
  Read, Grep, Glob, Edit and LSP are answered before it, so **plan mode, accept-edits
  and `Edit(abap:*)` rules don't cover remote Edits**. Rule 3 is the safeguard there.
- **Grep and Glob** need `--allowedTools Grep,Glob` at startup (`scripts/claude-abap`);
  a plugin can't add built-ins to the default tool set.
- **No undo.** Once Write has created an object, a later failure names its URI;
  nothing is deleted automatically.

## What survives what

| | mod reload | resume, rewind | fork | `/clear` |
|---|---|---|---|---|
| destination, inactive | kept (`$.state`) | kept, rewound with the transcript | kept, copied with the transcript | gone |
| transport | `/config` value only | `/config` value only | `/config` value only | `/config` value only |
| shown source, cache, LSP | gone (Read again) | gone | gone | gone |
| `/abap:exec`'s class | same | same | its own (new session ID) | a new one (not tested) |

`/abap:exec` names its class after the session ID; every class it created stays in
`$TMP`.

Open: a transport set in the session isn't saved to `$.state` yet, so a reload
or resume loses it.
