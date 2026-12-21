# claude-code-abap

ABAP code doesn't live on your disk. It lives in the SAP system, and the ADT MCP
server, which comes with SAP's
[ABAP Development Tools for VS Code](https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode),
is how Claude reaches it: open an object, save it, activate it, run ATC, all from the
chat.

claude-code-abap is a Claude Code mod that brings Claude Code's own way of working to those
objects. `Read`, `Grep`, `Glob`, `Edit`, `Write` and `LSP` accept `abap:` paths, and
the ADT MCP server does the work in SAP behind them. There's no local copy, no sync
and no second tool set to learn.

Claude Code is efficient in a codebase because it works **sparse**: Glob for names,
Grep with patterns that cover several at once (`get_value|set_value|lcl_buffer`), a
few lines around each hit (`-A/-B/-C`), then a Read of just the window it needs. Edit and Write show the same diff in the transcript
as for a local file, and `@` mentions, slash commands and `/config` learn about ABAP.
Activation, ABAP Unit and ATC stay the ADT MCP server's own tools. We didn't rebuild
ADT or Claude Code; we put the two together.

**Quick start:** [Requirements](#requirements), then [Setup](#setup).

## See it work

**Hand Claude the class you mean, and change it.**

![Typing @abap:zcl_hello_worl in Claude Code lists the matching class ZCL_HELLO_WORLD.CLAS with its description](docs/img/mention-typeahead.svg)

Type `@abap:` and the start of a name: matching objects appear with their
descriptions. Pick one and ask, the way `@file` attaches a local file. The source
goes along with your prompt, so Claude starts working right away, without looking
anything up first. A class over 2,000 lines comes as its outline instead (LSP
`documentSymbol`): methods, types and where each one starts, not the whole source.

![Claude Code session: the prompt @abap:ZCL_HELLO_WORLD.CLAS make it print Hello World attaches the class's whole source; Claude answers with the native Update row and diff, adding out->write( 'Hello World' ). at line 16, then asks whether to activate and run it](docs/img/native-edit.svg)

Then Claude edits it with the native Edit, and you see the same Update row and diff
as for a local file. The save goes to SAP and is syntax-checked there; activation
waits until you say so.

**Understand code you didn't write.**

> How does `CL_ABAP_TYPEDESCR=>DESCRIBE_BY_NAME` work, and where is it used in package `SAFF_CORE`?

```text
⏺ Grep(describe_by_name in abap:, package SAFF_CORE)
  ⎿  saff_generator.prog.abap:3019:    cl_abap_typedescr=>describe_by_name(
⏺ Grep(method describe_by_name in abap:CL_ABAP_TYPEDESCR.CLAS, 12 lines after)
⏺ Read(abap:saff_generator.prog.abap, lines 3005-3034)
⏺ Read(abap:cl_abap_typedescr.clas.abap, lines 387-406)

⏺ DESCRIBE_BY_NAME is the RTTI entry point for looking a type up by name:
  1. _check_sequence_of_c checks that p_name is character-like.
  2. _administration( mode = 'N' ) resolves the name to an internal type id and kind.
  3. _get_by_xtype returns the matching descriptor; any other kind raises TYPE_NOT_FOUND.
  In SAFF_CORE it's called once, in SAFF_GENERATOR's get_constant_as_struc (line 3019) …
```

Claude searched the system, read two short windows and answered with line numbers,
as it would in a local repository. Without the mod, it read the package object by
object and ended by saying its answer might be incomplete.

**Create a class that prints Hello World.**

> Create a class `ZCL_CCABAP_HELLO_WORLD` in `$TMP` that prints "Hello World" to the
> console when run, activate it and run it.

```text
⏺ Write(abap:$TMP/zcl_ccabap_hello_world.clas.abap)
  ⎿  File created successfully
⏺ adt-dev - abap_object_activate (ZCL_CCABAP_HELLO_WORLD)
  ⎿  Activation successful
⏺ abap - run (abap:zcl_ccabap_hello_world.clas.abap)
  ⎿  Hello World
```

Claude writes the class like a new file, and the object is created as it saves.
The system syntax-checks every save, so a mistake shows up right away, not at
activation. Then Claude runs the class, as F9 does in ADT. Without the mod, Claude
created and activated the class too, then stopped: it found no way to run it and
suggested pressing F9.

**What it took**, with and without the mod:[^measured]

| Task | claude-code-abap | ADT MCP server only |
| --- | --- | --- |
| Explain `DESCRIBE_BY_NAME` and find its use in `SAFF_CORE` | 4 calls · 22 s · 89k tokens | 109 calls · 230 s · 2.6M tokens |
| Create, activate and run a Hello World class | 3 calls · 23 s · 111k tokens | 10 calls · 51 s · 315k tokens, and no run |

## One session, one system

A local repository remembers things for you: which checkout you're in, which branch
you commit to, what you've changed. A chat with an SAP system has nothing like it, so
without help, every task starts like a new colleague's first morning: which system
are we on, where do changes go, which tool needs which ID.

The mod gives each session a scratch book, bound to one ABAP system:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/scratch-book-dark.svg">
  <img alt="The session's scratch book: /abap-destination, transport, Edit and Write write destination, transport and inactive on the abapSession page Claude reads, which also shows whether you are logged on; activation rubs inactive out; Read, Grep and @abap: write the margin notes Claude never reads. Without the page, Claude guesses the system, learns of a logoff from a failed call, doesn't know where saves are recorded, and says done while changes are still inactive" src="docs/img/scratch-book.svg">
</picture>

**The page Claude reads** holds three things, the way `git status` does in a repository.
It's sent with the first prompt and again only when something on it changes.

- **The system**, and whether you're logged on to it. It's set once, from `/config`
  or with `/abap-destination` (its hint names the logged-on destinations). Every `abap:` path and every call
  to the ADT MCP server goes there; a call aimed at another system is refused.
  Switching is always explicit.
- **The transport request** saves are recorded in. It's yours to choose: from
  `/config`, or when Write asks. Claude never picks one, and creating objects that
  are recorded in a transport stays off until you turn it on.
- **What is still inactive**, so Claude doesn't call the work done while a change
  waits for activation.

The difference shows on the first call. Without the mod, the prompt has to name the
system ("Use ADT destination A4H"), and even then the first call failed until Claude
looked up the full destination ID. With the mod, Claude already knew where it was.

**The margin notes** are the mod's own: Claude never reads them, it only runs into
them. They note which lines Claude has been shown, from which version of the source,
so Edit only changes lines it has read from the current source. If someone else saved
the object in the meantime, Claude reads it again.

## Where it isn't native

We'd rather say it here than have you find out:

- **Permissions cover some calls, not all.**
  - Checked (plan mode refuses, default mode asks): Write, `run`, creating a
    transport request, and the ADT MCP server's own tools, activation among them.
  - Not checked: Read, Grep, Glob, LSP and Edit on `abap:` paths. They are answered
    before the check, so plan mode and rules like `Edit(abap:*)` don't stop a remote Edit.

  In our test Claude kept to plan mode on its own; the mod's safeguard is that Edit
  only changes lines Claude has seen.
- **Grep and Glob need a startup flag**, which `scripts/claude-abap` passes for you
  ([why](#setup)).
- **No `/diff`.** Remote saves have no local file, so `/diff` doesn't show them.
- **There's no undo.** If a Write fails after the object was created, the mod names
  it; nothing is deleted automatically.

The rules, the scratch book in detail and what survives a resume: [SOUL.md](SOUL.md).
Internals: [docs/architecture.md](docs/architecture.md).

[^measured]: One run each, same model (Opus 5.5) and system; the prompt without the mod also names the destination. Tool calls don't count ToolSearch; tokens are input (cache reads included) plus output over all requests, subagents included.

## Requirements

- macOS or Linux. Windows isn't tested yet; it may work.
- Claude Code **2.1.339 or later**. Older versions refuse the mod.
- Node.js 22.18 or later on `PATH`, to run the mod's `.ts` sidecar.
- SAP's [ADT for VS Code 1.2.1](https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode),
  which brings both halves the mod uses:
  - its ADT MCP server (ADT MCP Server **3.62.1**), connected to your Claude Code
    session under any name ([Connect the ADT MCP server](#connect-the-adt-mcp-server)).
    It's the only way the mod reaches SAP.
  - its language server `adt-ls`, for LSP, Grep across objects and `run`. It's found
    automatically (version 1.2.1 first, else the newest installed).
- A destination that logs on without interaction (for SNC, `libsapcrypto`).

If the connected ADT MCP server lacks a tool the mod calls, a line under the logo
says so, and `/abap-status` names the tool and what stops working.
`npm run smoke` checks a server in depth ([Smoke test](#smoke-test)).

## Setup

### Connect the ADT MCP server

The mod reaches SAP only through the ADT MCP server that ADT for VS Code provides.
Claude Code connects it like any other MCP server, under the name you give it in
`.mcp.json` (project), `~/.claude.json` (user) or `claude mcp add`:

```json
{
  "mcpServers": {
    "adt-dev": { "type": "http", "url": "<the server's URL from ADT for VS Code>", "headers": { "Authorization": "Bearer ${ADT_TOKEN}" } }
  }
}
```

The mod looks for `adt-dev`. Under another name, set that name in `/config` →
**abap** → **ADT MCP server**, spelled the way `/mcp` lists it (`sap-adt`, or
`plugin:<plugin>:<server>` for a server a plugin ships). Nothing is detected
or switched for you: the mod never calls a server you didn't name.

If the name is wrong, the mod says so instead of failing quietly:

- a dim line under the logo: `abap: no MCP server "adt-dev" (found: sap-adt) · set /config → abap → ADT MCP server · /abap-status`,
  where `found` names the connected servers that offer ADT tools;
- `/abap-status`, `/abap-destination` and the first `abap:` call give the same advice;
- the model is told the server is missing, so it tells you once and doesn't call
  another server's ADT tools instead.

A server that is listed but not connected (signing in, disabled, failed) is
shown in `/abap-status`; fix it in `/mcp`.

### Install the mod

The repository is its own plugin marketplace. At the prompt of a terminal session:

```
/plugin install abap --marketplace albertmink/claude-code-abap
```

Answer `y` to **Add marketplace?**, pick a scope (user scope loads it in every session), then set the
options below. From a shell instead: `claude plugin install abap --marketplace albertmink/claude-code-abap`.
In the desktop app: **+** next to the prompt box → **Plugins** → **Add marketplace** with
`albertmink/claude-code-abap`, then **Add plugin**.

The repository is private: the install works only for people who can read it on GitHub and whose machine
already holds a git credential for github.com (an SSH key, or `gh auth login` then `gh auth setup-git`).
The install never asks for one.

### Start the mod

1. Start Claude Code with Grep and Glob in its tool set ([why](#why---allowedtools-grepglob)):

   ```sh
   claude --allowedTools Grep,Glob
   ```

   Working on the mod itself, run it from a clone instead: `scripts/claude-abap`
   (`claude --plugin-dir . --allowedTools Grep,Glob`), see [Development](#development).

2. Bind a destination with `/abap-destination <ID>` (its hint names the logged-on destinations; a system ID
   like `A4H` works too). How a session picks one when you don't: [SOUL.md](SOUL.md).
3. Run `/abap-status` to check: it shows the destination, the ADT MCP server, the
   language server, and whether the server offers every tool the mod calls.

**Options** in `/config` → **abap**:

- **ADT destination**: where sessions start; `/abap-destination` saves here.
- **Offered destinations**: listed first, **A4H, QAS, SBX, TST** by default.
- **ADT MCP server**: your ADT MCP server's name as `/mcp` lists it, `adt-dev` by default ([Connect the ADT MCP server](#connect-the-adt-mcp-server)).
- **Transport request**: for Edit and Write.
- **Write objects recorded in transports**: off by default, see [Transports for Write](#transports-for-write).
- **ADT LS executable**: found automatically from the VS Code extension.
- **SNC library**: or export `SNC_LIB`; on macOS the Secure Login Client's
  `libsapcrypto.dylib` is used when neither is set.

#### Why `--allowedTools Grep,Glob`?

`scripts/claude-abap` exists only for this flag. On macOS and Linux,
Claude Code leaves the built-in Grep and Glob out of the default tool set. Only that
startup flag brings them back; a settings allow rule doesn't, and a mod can't: a
mod's `tool.list` may not add a built-in's name. Without the flag everything except
remote Grep and Glob works.

## Tools on `abap:` paths

- **Read** an object or a window of it; **Grep** one object, a function group or the whole system; **Glob** objects by name.
- **Edit** lines Claude has seen; **Write** a new class, interface or program.
- **LSP**: outline, definition, references, implementations, hover, object search.
- `@abap:` mentions, `/abap-destination`, `/abap-status`, and `/abap:exec` for a quick snippet.

### `@abap:` mentions

Type `@abap:` and at least three characters of an object name in the prompt:
matching objects from ADT's object search appear beneath the file suggestions
(`@abap:ZCL_FOO.CLAS`, with its type and description), one search per prefix,
narrowed locally as you type. Sending the prompt attaches the object, as `@file`
attaches a file:

| Object | Attached | Counts as read for `Edit` |
| --- | --- | --- |
| Up to 2,000 lines and 48 KiB | the whole source | yes |
| Larger | its `documentSymbol` outline, not source (about 20× smaller at the limit, 75× for a 29,000-line class); for a class, of the main file and its includes, leaving out (and naming) includes past 48 KiB | no; Read a body from the outline |
| Larger AFF JSON file (`.msag.json`, `.enho.json`, …) | a skeleton: valid JSON with every object and key, each array over 5 items cut to its first 3, and the cut arrays with item counts, lines and a Grep for one item | no |
| Larger, without an outline (the ADT MCP server has none for the type, or it failed; JSON that doesn't parse) | the first 2,000 lines / 48 KiB | those lines |
| `@abap:ZCL_FOO#L10-20` | that range, whatever the object's size | those lines |

What was attached is said both ways. The model's block starts with an `Attached:`
line saying what it got and why (`outline, not source: 29,039 lines (1.1 MB) is over
the 2,000 lines / 48 KiB a mention attaches whole`). You see the same summary as a
dim `↳ @abap:…` line under your prompt.

### Transports for Write

Write decides like the ADT MCP server's `abap_transport_get_request`: it asks CTS (ADT's transport
check) whether creating this object in this package is recorded. CTS's answer covers
the package's transport layer, the system and client change settings and namespaces,
not just the package name.

| CTS says | Write |
| --- | --- |
| not recorded (`$TMP` and other local packages, packages or systems without recording) | creates the object without a transport, in any package |
| recorded, or the object is locked in a request | refuses and creates nothing, unless **Write objects recorded in transports** is on in `/config` |
| recorded, with that option on | uses the session's request (**Transport request** in `/config`, or one set with `mcp__abap__transport`) if ADT offers it; otherwise refuses and lists the offered requests, so the model can ask you. A locked object offers only its lock's request |
| an error | refuses and creates nothing |

The mod never picks a request itself. Because not-recorded creations are allowed in
any package, a system that doesn't record customer objects lets Write create
`ZCL_…` even in an SAP package (on a test system, `SEOK`), after the permission prompt, as ADT's
own wizard does. Once the object exists, a failure says so and names its URI; nothing
is deleted automatically.

### Skill: `/abap:exec`

Runs an ABAP snippet on the destination: Write stages it in a console class `ZCL_AEXEC_<TOKEN>` in `$TMP` (`<TOKEN>`: the first 20 hex digits of the Claude Code session ID; which class a resume or fork uses: [SOUL.md](SOUL.md#what-survives-what)), the ADT MCP server activates it, `mcp__abap__run` runs it. Claude may start it by itself; Write, activation and the run each go through the permission check, so in default mode every run asks. The class stays in `$TMP`.

### Reference

<details>
<summary>Every tool in detail</summary>

**`Read`**

`abap:ZCL_FOO`, `abap:ZCL_FOO.CLAS`, `abap:zcl_foo.clas.testclasses.abap` or the canonical `abap:/repotree-v1/<destination>/…` URI. 200 lines within 32 KiB by default; `allow_large` raises the budget to 256 KiB (a window the budget cut carries native's `truncatedByTokenCap`). The context reports the URI, range and exact `Continue` values; a partial window of an ABAP file over 2,000 lines also points to `documentSymbol`.

**`Grep`**

- One object by name or URI, JavaScript regex, ripgrep output. `-A/-B/-C`, `-i`, `-o`, `multiline`, `head_limit`, `offset`. Content mode by default.
- **A function group** (`abap:SEOK.FUGR`, `abap:SEOK`) is searched like a directory: every source file (main program, function modules, includes), in ripgrep's multi-file form, `files_with_matches` by default; its main program alone takes its canonical URI. Case-insensitive by default, as ABAP is; `-i: false` for exact case.
- **Across objects:** `path` `abap:` searches the repository through ADT's source search in the ADT LS (`adtLs/repository/sourceSearch`; ADT 1.2.1 has no MCP tool for it), one search per `|` alternative by its most selective identifier token (words and operators split on `[^A-Za-z0-9_/]`; non-keywords of length ≥3 preferred).
- `glob` parts (comma- or space-separated) by shape: a package name (`SEOK`, `$TMP`; subpackages included), `*.<type>[.abap]` (`*.clas.abap`, `*.intf`), `*.<include>.abap` (`*.testclasses.abap`; only hits in that include), or an object name pattern `<NAME>[.<TYPE>]` with `*`/`?` anywhere, matched against the whole name (`cl_aff*handler` ends in `HANDLER`), which the object search resolves into exact names first (at most 50 per pattern, said when reached); parts of one kind are alternatives; kinds narrow each other. `type` an object type (`clas`, `intf`, …).
- ADT answers locations without line text, so the first 40 hit files are fetched in full and grepped with the pattern in ripgrep's multi-file form (`uri:line:text`, `uri-line-text` for context): regex, `-A/-B/-C` and `multiline` all work, and shown lines count as read for Edit; files past 40 are named in the context.
- A pattern of plain identifiers in `files_with_matches` (the default, with `totalFiles` as native sets it) or `count` mode is answered from the locations alone, without fetching.
- ADT returns one page of results and never says it cut them: with 30 or more objects in a result the context says it is probably incomplete; narrow it with `glob` or `type`.

**`Glob`**

Objects by name: `path` `abap:` (whole system) or `abap:<PACKAGE>` (subpackages included), `pattern` `<NAME>[.<TYPE>]` with `*` and `?` (`cl_aff_*`, `*.intf`). Returns `abap:<NAME>.<TYPE>` entries for Read, Grep and LSP; at most 50 (ADT's limit, then `truncated`, and `countIsComplete: false` with `totalMatches` a floor). `*.devc` finds package names for a Glob `path` or Grep `glob`. Lists objects, not their include files.

**`Edit`**

Canonical URI. The replaced lines must have been shown (by a Read window or Grep content lines) from the **current** saved source. If anyone saved the object since then, Edit refuses and asks for a reread. Saves, reads back and syntax-checks; never activates. The check after a save is the ADT MCP server's check of the whole object (on ADT 1.2.1 errors only, no warnings). Write checks the same way.

**`Write`**

- Creates a class, interface or program: `abap:<PACKAGE>/<name>.<type>.abap` with type `clas`, `intf` or `prog` (`abap:$TMP/zcl_foo.clas.abap`). The content must declare that object, and a new one takes its description from the ABAP Doc line above `CLASS`/`INTERFACE`/`REPORT`: `"! <p class="shorttext synchronized">…</p>` (60 characters at most).
- Validates, asks CTS whether the creation is recorded ([Transports for Write](#transports-for-write)), creates, replaces ADT's template with the content, reads back and syntax-checks; never activates.
- On an existing object (its URI, `abap:<name>.<type>.abap`, or the package path) it overwrites the whole source, which needs all of it read first.
- Other types are created with the ADT MCP server's `abap_object_create`.

**`LSP`**

- Operations: `documentSymbol` (from the ADT MCP server for class and interface sources, from the ADT LS for programs, function modules and function group includes, both in the same outline), `goToDefinition`, `hover` and `findReferences` (from the ADT LS), `goToImplementation` (computed from the ADT LS, below), and `workspaceSymbol`.
- `workspaceSymbol`: objects by name through the object search: `query` a name or part of one with `*`/`?`, optionally `.<TYPE>`, `*` appended without a wildcard; `filePath` any `abap:` path; native's `Found N symbols in workspace:` with one `abap:<NAME>.<TYPE>:` section per object, its type and description; at most 50.
- `documentSymbol` is a compact outline. On a class (`abap:ZCL_FOO`, its main file) it covers the main file and its includes (test classes, local definitions and implementations, macros), fetched in parallel, one section per file with symbols, headed by its shorthand because Read offsets are per file; an include that fails is named in the context.
- Per file: the URI once, groups by kind and visibility (a file with several classes is grouped by class first, each class with its definition and implementation ranges; symbols without a class go under `(file level)`), names A-Z, `start-end (lines)` per body (forms, function modules, modules and event blocks included; an event block's range is its statement line, as the ADT LS gives it), the five largest bodies, one-line declarations as name lists, macros without a range still listed;
- `query` filters (on the ADT MCP server's side for classes and interfaces): leading `kind:<kind>[,<kind>]` terms (`class`, `testclass`, `method`, `testmethod`, `type`, …; `form`, `function`, `module` and `eventblock` only outside classes and interfaces, where they are refused with the kinds a class has) and a case-insensitive name regex, e.g. `kind:testmethod` or `kind:method ^get_`.
- On an AFF JSON file (the ADT MCP server has no outline for those) the JSON skeleton described under mentions.
- A partial `Read` of a JSON file says it isn't valid JSON on its own and where in the structure it starts and ends (`messages[23] of 900`).
- `findReferences` and several definitions group files by package, each named by its AFF file name shorthand (`abap:zcl_foo.clas.abap`; the full URI only when another hit file has the same name or it is on another destination), with `line:character` positions in line order and `(lines a-b)` only for multi-line spans; one definition reads as native's `Defined in abap:<file>:L:C`, its package (and lines) on the next line.
- `findReferences` names each hit's kind from the statement at its line (the first 100 hit files are read, 8 at a time): `(declaration)`, `(implementation)`, `(redefinition)` and `(package interface)` follow their positions, a line under the header counts every kind (`1 declaration, 6 implementations, 80 calls, …`), and `NEW x( )`, which ADT reports twice (at `NEW` and at the name), counts once.
- `goToImplementation` on a method (its declaration, an implementation or a call) lists the `METHOD` bodies that implement or redefine it: on a call, from the definitions ADT returns there (the declaration plus the implementations it knows); elsewhere from the first call among its references; without a call, from the bodies among the references. The context says which.
- `hover` starts with native's `Hover info at L:C:`.
- Empty results use native's sentences with ADT in place of the language server.
- A `character` off an identifier (a blank, the line start, a bracket, a statement keyword such as `CLASS` or `TYPE`, which ADT has no answer for) moves to the nearest identifier on the line, or to the one `query` names, and the context says so; a column past the end of the line is refused.

**The mod's own tools and commands**

| Tool or command | What it does |
| --- | --- |
| `mcp__abap__search` | Object **names** with `*` wildcards. |
| `mcp__abap__run` | Runs an `IF_OO_ADT_CLASSRUN` class (active version), like F9. |
| `mcp__abap__destination` | Binds the session to a destination the user named. |
| `mcp__abap__transport` | Sets the session's transport request for Edit and Write (`transport`, one the user chose; `""` clears it), or creates one (`description` and `path`, the Write's `abap:<PACKAGE>/…`; only with **Write objects recorded in transports** on, after the permission check). Kept for this load of the mod, not saved in `/config`. |
| `/abap-destination` | Lists the offered destinations, then the rest; or binds one and saves it in `/config`: `/abap-destination QAS`. After the space, the dim argument hint names the logged-on destinations, offered first, and a typed prefix of the ID completes. Once the command name is typed out, the menu also offers it whole with each destination, below the command itself. |
| `/abap-status` | Destination, MCP server, language-server state, and the ADT contract: whether the ADT MCP server offers every tool the mod calls, by name. |

</details>

## Contributing

### Development

```sh
git clone https://github.com/albertmink/claude-code-abap.git && cd claude-code-abap && npm ci
npm run check                                   # typecheck, validate, unit tests, and plugin tests
claude plugin validate .                        # manifest and mod static analysis
claude plugin test                              # mod tests
node --test test/*.spec.ts                      # core and sidecar unit tests
claude --plugin-dir . --allowedTools Grep,Glob  # interactive session with the mod loaded
node scripts/scratch-book.ts                    # redraw docs/img/scratch-book{,-dark}.svg
```

### Smoke test

`npm run smoke` checks the mod against a live ADT MCP server, which the unit tests and the mod tests mock. It starts with the contract, without a model: it finds the ADT MCP server's entry where Claude Code would (local scope, the project's `.mcp.json`, user scope, then enabled plugins; `${VAR}` expanded, headers never printed), asks the server for `tools/list` and fails if any tool the mod calls (`REQUIRED_ADT_TOOLS` in `src/core/contract.ts`) is missing. It prints the server's name and version, and warns when it isn't the one Requirements names.

Then it runs the checks, each in one real headless Claude Code session with the mod loaded from this repo, at most 4 at a time. A check passes when the tool was called with the expected input, the result is not an error and it has the expected text; the model's own reply isn't looked at. By default every check is read-only: each tool and LSP operation on `abap:` paths, repository and function group Grep, search in plan mode, an `@abap:` mention, and a Write refused because the creation would be recorded in a transport request. The checks are the tables in `scripts/smoke.ts`; `--list` prints them.

`--edit` adds two checks that write: each saves one line on your own `$TMP` class `ZCL_COFFEE` and saves the old line back, once after a Read and once after a repository Grep with context. They run one after another after all the others, and never activate anything (every run has `abap_object_activate` disallowed).

It needs a running ADT MCP server that is logged on and a logged-in Claude Code. Every check is one Haiku session (`--model haiku`), so a full run is as many sessions as `--list` prints checks. It prints one `PASS` or `FAIL` line per check (a `FAIL` says why) and exits 1 if the contract or any check failed. `CLAUDE_CODE_ABAP_DESTINATION` picks the destination (default `A4H_001_DEVELOPER_EN`).

```sh
npm run smoke                          # contract, then every read-only check
npm run smoke -- --edit                # also the two Edit checks on ZCL_COFFEE (writes to SAP, then reverts)
npm run smoke -- --only outline        # only the checks whose name contains "outline"
npm run smoke -- --list                # print the check names and stop
npm run smoke -- --server <name>       # the MCP server (default: the mod's adtServer option, else adt-dev; plugin:<plugin>:<server> too)
npm run smoke -- --timeout 120         # seconds per check (default 300)
npm run smoke -- --log /tmp/smoke      # keep each session's stream-json in that folder
```

### CI

`.github/workflows/check.yml` runs on every PR and every push to main, on Node.js 22.18 (the floor) and 24: `npm ci`, `npm run typecheck`, `node --test test/*.spec.ts`, `claude plugin validate .` (the manifest, the hooks module and `.claude-plugin/marketplace.json`) and `claude plugin test`. Actions are pinned to commit SHAs. Dependabot proposes action and npm updates monthly (`.github/dependabot.yml`) and security updates as soon as an alert is raised; `@types/node` stays at the Node.js floor. Neither `claude plugin` command needs a login, so CI uses no secrets. CI installs the npm package `@anthropic-ai/claude-code` at a pinned version.

The mod types in `.claude-plugin/types/` are committed. Claude Code writes them only when a logged-in session loads the mod, so CI can't regenerate them. When Claude Code rewrites them after an update (the first line names the version), commit the new files and bump the pinned CLI version in the workflow to match.

### Manual live checks

A quick look by hand, without the smoke test (read-only unless noted), with
`scripts/claude-abap -p …`:

- Grep `abap:OO.MSAG` for `"404"`.
- Glob `cl_aff_*` in `abap:SAFF_CORE`.
- Grep, `documentSymbol`, `goToDefinition` and `hover` on
  `CL_SEEF_AFF_OBJECTHANDLER_ENHO` (superclass `CL_AFF_OBJECT_HANDLER`).
- Edit on a `$TMP` class: save and check, then a refused second Edit without a
  reread, then a cleanup Edit.

## Status and license

Version 0.1.0, built and tested against ADT for VS Code 1.2.1. MIT, see [LICENSE](LICENSE).
