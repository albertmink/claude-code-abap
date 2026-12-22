# claude-code-abap

SAP provides an ADT MCP server, which comes with SAP's
[ABAP Development Tools for VS Code](https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode),
that provides ABAP-specific tools, such as open an object, edit it, activate it, run ATC and many more.
The 30-plus tools can be called by any harness that supports MCP tools.

The background story of this project goes like this.
Around August, I wondered why some harnesses do better at answering prompts like `Name the message 404 in the message class 00` or similar ones that a human would answer by running a full-text search.
What I observed was an absurd amount of tool calls, all circumventing the large tool response size by piping to the local file system, followed by bash commands that grep in the file.
Because they don't know that the JSON-RPC tool response itself encodes another JSON data set (heavily escaped and a one-line beast) -- the message class file content -- they really struggled when trying to answer.
Some harnesses even read smaller hunks, piece by piece, into context. Quite an excessive use of context and definitely not the smartest.
We will come back to this example later.

This Claude Code plugin provides native tools that are the bread and butter when autonomously discovering the codebase and performing edits.
Using the **mod** extension mechanism in Claude Code, the native `Read`, `Edit`, `Grep`, `Glob` and `Write` tool calls on paths starting with `abap:` are caught and redirected through a tiny TypeScript layer into the connected ABAP system, via the ADT MCP server.
So an `Edit(abap:zcl_hello_world.clas)` is effectively calling the edit tool of the ADT MCP server, yet providing Claude Code's native look and feel.
Where it gets interesting is the `Grep` command, which lets you search for strings (believe it or not, you can grep for two strings and agents love that ;)) in a subset of ABAP objects, e.g. in a certain package, or objects that match the pattern `cl_abap_*`.
And it does the -A/-B/-C thing and puts lines after, before and around the hits into the response, which makes it a **sparse** read operation within one tool call.
No heavy reading of the file into context, then relying on the LLM to identify the relevant parts.
Coming back to my previous point: this `Grep` tool has no problem one-shotting the prompt `Name the message 404 in the message class 00`.
In addition, `Write` simply puts source code into the ABAP system (classes, interfaces and programs only), no lengthy ADT MCP tool sequence about which objects can be created, then calling a tool that answers what is needed to create the object, then creating the empty object, then putting the code into the object with another edit tool call.
All that for a class or other primitive ABAP object doesn't feel right.

If it's not been clear up to this point: no local files are written or edited.
It all happens in the ABAP system via the ADT MCP server. The tiny TS layer is just glue that redirects the native tools and enriches them with ABAP semantics.
It prioritizes the native `Read`, `Grep` and so on over their ADT MCP counterparts, yet the unambiguous and very ABAP-specific tools from ADT MCP are also in.
So activate, run ATC, run unit tests and all that are still there in their original shape.

**Quick start**, with the ADT MCP server [connected](#connect-the-adt-mcp-server):

```sh
claude plugin install abap --marketplace albertmink/claude-code-abap
claude --allowedTools Grep,Glob    # every session: without it, Grep and Glob are missing
```

Every Claude session is tied to one ABAP system at a time. You can run `/abap-destination A4H` in the session to select a destination, and `/abap-status` to check the configuration. The details:
[Requirements](#requirements), [Setup](#setup).

From here on, the agent increasingly writes text and graphics.
The tool design and shape of this plugin were designed by agents for agents.
Countless local session transcripts helped identify the shortcuts a Claude Code mod can take.
Not sure whether this extensibility mechanism (not Clean Core!) can be applied to other harnesses.




## See it work

**Hand Claude the class you mean, and change it.**

![Typing @abap:zcl_hello_worl in Claude Code lists the matching class ZCL_HELLO_WORLD.CLAS with its description](docs/img/mention-typeahead.svg)

Type `@abap:` and the start of a name: matching objects appear with their
descriptions. Pick one and ask, the way `@file` attaches a local file. The source
goes along with your prompt, so Claude starts working right away, without looking
anything up first. A large object comes as its outline instead
([what is attached when](#abap-mentions)).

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

[^measured]: One run each, same model (Opus 5.5) and system; the prompt without the mod also names the destination. Tool calls don't count ToolSearch; tokens are input (cache reads included) plus output over all requests, subagents included.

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

**The page Claude reads** works like `git status`:

- **The system**, and whether you're logged on to it. You set it once, from `/config`
  or with `/abap-destination`; switching is always explicit.
- **The transport request** saves are recorded in. You choose it; Claude never does.
- **What is still inactive**, so Claude doesn't call the work done while a change
  waits for activation.

The difference shows on the first call. Without the mod, the prompt has to name the
system ("Use ADT destination A4H"), and even then the first call failed until Claude
looked up the full destination ID. With the mod, Claude already knew where it was.

**The margin notes** are the mod's own: Claude never reads them, it only runs into
them. Edit only changes lines Claude has read from the current source; if someone
else saved the object in the meantime, Claude reads it again.

How each of these is set, cleared and kept across a resume:
[SOUL.md](SOUL.md#the-four-things-a-session-tracks).

## Where it isn't native

We'd rather say it here than have you find out:

- **Plan mode doesn't stop a remote Edit**, and neither do `Edit(abap:*)` rules.
  Write, `run` and activation do go through the permission check.
- **Grep and Glob need a startup flag**, `claude --allowedTools Grep,Glob`, in every
  session. Installing the plugin doesn't bring them ([why](#why---allowedtools-grepglob)).
- **No `/diff`** and **no undo** for remote saves.

The details, the rules the mod keeps and what survives a resume:
[SOUL.md](SOUL.md#where-it-looks-native-and-where-it-cant-be). Internals:
[docs/architecture.md](docs/architecture.md).

## Requirements

- macOS or Linux. Windows isn't tested yet; it may work.
- Claude Code **2.1.339 or later**. Older versions refuse the mod.
- Node.js 22.18 or later on `PATH`, to run the mod's `.ts` sidecar.
- SAP's [ADT for VS Code 1.2.1](https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode),
  which brings both halves the mod uses:
  - its ADT MCP server, connected to your Claude Code session under any name
    ([Connect the ADT MCP server](#connect-the-adt-mcp-server)). It's the only way the
    mod reaches SAP. It reports itself as ADT MCP Server **3.62.1**: the server is the
    one ADT for Eclipse ships too, and carries the Eclipse release's version number.
  - its language server `adt-ls`, for LSP, Grep across objects and `run`. It's found
    automatically (version 1.2.1 first, else the newest installed).
- A destination that logs on without interaction (for SNC, `libsapcrypto`).

If the connected server lacks a tool the mod calls, the mod says so
([Troubleshooting](#troubleshooting)).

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

The bearer token is the VS Code setting `adt.mcpServer.token`. Export it as
`ADT_TOKEN` before starting Claude Code, or put it in the header directly in a
config file only you can read.

The mod looks for `adt-dev`. Under another name, set that name in `/config` →
**abap** → **ADT MCP server**, spelled the way `/mcp` lists it (`sap-adt`, or
`plugin:<plugin>:<server>` for a server a plugin ships). Nothing is detected
or switched for you: the mod never calls a server you didn't name.

### Install the plugin

The repository is its own plugin marketplace. At the prompt of a terminal session:

```
/plugin install abap --marketplace albertmink/claude-code-abap
```

Answer `y` to **Add marketplace?**, pick a scope (user scope loads it in every session), then set the
options below. From a shell instead: `claude plugin install abap --marketplace albertmink/claude-code-abap`.
In the desktop app: **+** next to the prompt box → **Plugins** → **Add marketplace** with
`albertmink/claude-code-abap`, then **Add plugin**.

### Start the mod

1. Start Claude Code with Grep and Glob in its tool set, every time
   ([why](#why---allowedtools-grepglob)):

   ```sh
   claude --allowedTools Grep,Glob
   ```

   A shell alias saves typing it: `alias claude-abap='claude --allowedTools Grep,Glob'`.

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

On macOS and Linux, Claude Code leaves the built-in Grep and Glob out of the default
tool set. Only that startup flag brings them back. Installing the plugin doesn't, a
settings allow rule doesn't, and a mod can't: a mod's `tool.list` may not add a
built-in's name. Without the flag everything except remote Grep and Glob works.

## Troubleshooting

`/abap-status` is the first stop: it shows the destination and whether you're logged
on, the ADT MCP server and its connection, the language server, and whether the
server offers every tool the mod calls, naming any that are missing and what stops
working without them.

- **The server name is wrong.** The mod says so instead of failing quietly:
  - a dim line under the logo: `abap: no MCP server "adt-dev" (found: sap-adt) · set /config → abap → ADT MCP server · /abap-status`,
    where `found` names the connected servers that offer ADT tools;
  - `/abap-status`, `/abap-destination` and the first `abap:` call give the same advice;
  - the model is told the server is missing, so it tells you once and doesn't call
    another server's ADT tools instead.
- **The server is listed but not connected** (signing in, disabled, failed):
  `/abap-status` shows it; fix it in `/mcp`.
- **A tool the mod calls is missing** from the server: a line under the logo says so,
  and `/abap-status` names it. Requirements names the server version the mod is
  built against.
- **Grep or Glob on `abap:` paths isn't offered:** the session was started without
  `--allowedTools Grep,Glob`.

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
| Larger | its `documentSymbol` outline, not source¹ | no; Read a body from the outline |
| Larger AFF JSON file (`.msag.json`, `.enho.json`, …) | a skeleton² | no |
| Larger, without an outline (the ADT MCP server has none for the type, or it failed; JSON that doesn't parse) | the first 2,000 lines / 48 KiB | those lines |
| `@abap:ZCL_FOO#L10-20` | that range, whatever the object's size | those lines |

1. The outline is about 20× smaller than the source at the limit, 75× for a
   29,000-line class. For a class it covers the main file and its includes; an
   include past 48 KiB is left out, and named.
2. The skeleton is valid JSON with every object and key. Each array over 5 items is
   cut to its first 3, and the cut arrays are listed with their item counts, their
   lines and a Grep for one item.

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

### Every tool in detail

What each tool accepts and answers on `abap:` paths, option by option:
[docs/reference.md](docs/reference.md).

### The mod's own tools and commands

| Tool or command | What it does |
| --- | --- |
| `mcp__abap__search` | Object **names** with `*` wildcards. |
| `mcp__abap__run` | Runs an `IF_OO_ADT_CLASSRUN` class (active version), like F9. |
| `mcp__abap__destination` | Binds the session to a destination the user named. |
| `mcp__abap__transport` | Sets the session's transport request for Edit and Write (`transport`, one the user chose; `""` clears it), or creates one (`description` and `path`, the Write's `abap:<PACKAGE>/…`; only with **Write objects recorded in transports** on, after the permission check). Kept for this load of the mod, not saved in `/config`. |
| `/abap-destination` | Lists the offered destinations, then the rest; or binds one and saves it in `/config`: `/abap-destination QAS`. After the space, the dim argument hint names the logged-on destinations, offered first, and a typed prefix of the ID completes. Once the command name is typed out, the menu also offers it whole with each destination, below the command itself. |
| `/abap-status` | Destination, MCP server, language-server state, and the ADT contract: whether the ADT MCP server offers every tool the mod calls, by name. |

## Contributing

Development setup, the live smoke test against an ADT MCP server, and CI:
[CONTRIBUTING.md](CONTRIBUTING.md).

## Status and license

Version 0.1.0, built and tested against ADT for VS Code 1.2.1. MIT, see [LICENSE](LICENSE). Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) says.
