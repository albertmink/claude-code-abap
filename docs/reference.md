# Tool reference

What `Read`, `Grep`, `Glob`, `Edit`, `Write` and `LSP` accept and answer on `abap:`
paths. The overview, `@abap:` mentions, transports and the mod's own tools:
[README.md](../README.md#tools-on-abap-paths).

## Read

`abap:ZCL_FOO`, `abap:ZCL_FOO.CLAS`, `abap:zcl_foo.clas.testclasses.abap` or the canonical `abap:/repotree-v1/<destination>/…` URI. 200 lines within 32 KiB by default; `allow_large` raises the budget to 256 KiB (a window the budget cut carries native's `truncatedByTokenCap`). The context reports the URI, range and exact `Continue` values; a partial window of an ABAP file over 2,000 lines also points to `documentSymbol`.

## Grep

- One object by name or URI, JavaScript regex, ripgrep output. `-A/-B/-C`, `-i`, `-o`, `multiline`, `head_limit`, `offset`. Content mode by default.
- **A function group** (`abap:SEOK.FUGR`, `abap:SEOK`) is searched like a directory: every source file (main program, function modules, includes), in ripgrep's multi-file form, `files_with_matches` by default; its main program alone takes its canonical URI. Case-insensitive by default, as ABAP is; `-i: false` for exact case.
- **Across objects:** `path` `abap:` searches the repository through ADT's source search in the ADT LS (`adtLs/repository/sourceSearch`; ADT 1.2.1 has no MCP tool for it).
  - One search per `|` alternative, by its most selective identifier token (words and operators split on `[^A-Za-z0-9_/]`; non-keywords of length ≥3 preferred).
  - `glob` narrows it, in parts (comma- or space-separated) recognised by shape:
    - a package name (`SEOK`, `$TMP`; subpackages included);
    - `*.<type>[.abap]` (`*.clas.abap`, `*.intf`);
    - `*.<include>.abap` (`*.testclasses.abap`; only hits in that include);
    - an object name pattern `<NAME>[.<TYPE>]` with `*`/`?` anywhere, matched against the whole name (`cl_aff*handler` ends in `HANDLER`), which the object search resolves into exact names first (at most 50 per pattern, said when reached).

    Parts of one kind are alternatives; kinds narrow each other.
  - `type` narrows to an object type (`clas`, `intf`, …).
- ADT answers locations without line text, so the first 40 hit files are fetched in full and grepped with the pattern in ripgrep's multi-file form (`uri:line:text`, `uri-line-text` for context): regex, `-A/-B/-C` and `multiline` all work, and shown lines count as read for Edit; files past 40 are named in the context.
- A pattern of plain identifiers in `files_with_matches` (the default, with `totalFiles` as native sets it) or `count` mode is answered from the locations alone, without fetching.
- ADT returns one page of results and never says it cut them: with 30 or more objects in a result the context says it is probably incomplete; narrow it with `glob` or `type`.

## Glob

Objects by name: `path` `abap:` (whole system) or `abap:<PACKAGE>` (subpackages included), `pattern` `<NAME>[.<TYPE>]` with `*` and `?` (`cl_aff_*`, `*.intf`). Returns `abap:<NAME>.<TYPE>` entries for Read, Grep and LSP; at most 50 (ADT's limit, then `truncated`, and `countIsComplete: false` with `totalMatches` a floor). `*.devc` finds package names for a Glob `path` or Grep `glob`. Lists objects, not their include files.

## Edit

Canonical URI. The replaced lines must have been shown (by a Read window or Grep content lines) from the **current** saved source. If anyone saved the object since then, Edit refuses and asks for a reread. Saves, reads back and syntax-checks; never activates. The check after a save is the ADT MCP server's check of the whole object (on ADT 1.2.1 errors only, no warnings). Write checks the same way.

## Write

- Creates a class, interface or program: `abap:<PACKAGE>/<name>.<type>.abap` with type `clas`, `intf` or `prog` (`abap:$TMP/zcl_foo.clas.abap`). The content must declare that object, and a new one takes its description from the ABAP Doc line above `CLASS`/`INTERFACE`/`REPORT`: `"! <p class="shorttext synchronized">…</p>` (60 characters at most).
- Validates, asks CTS whether the creation is recorded ([Transports for Write](../README.md#transports-for-write)), creates, replaces ADT's template with the content, reads back and syntax-checks; never activates.
- On an existing object (its URI, `abap:<name>.<type>.abap`, or the package path) it overwrites the whole source, which needs all of it read first.
- Other types are created with the ADT MCP server's `abap_object_create`.

## LSP

- Operations: `documentSymbol` (from the ADT MCP server for class and interface sources, from the ADT LS for programs, function modules and function group includes, both in the same outline), `goToDefinition`, `hover` and `findReferences` (from the ADT LS), `goToImplementation` (computed from the ADT LS, below), and `workspaceSymbol`.
- `workspaceSymbol`: objects by name through the object search: `query` a name or part of one with `*`/`?`, optionally `.<TYPE>`, `*` appended without a wildcard; `filePath` any `abap:` path; native's `Found N symbols in workspace:` with one `abap:<NAME>.<TYPE>:` section per object, its type and description; at most 50.
- `documentSymbol` is a compact outline.
  - On a class (`abap:ZCL_FOO`, its main file) it covers the main file and its includes (test classes, local definitions and implementations, macros), fetched in parallel.
  - Each file with symbols gets its own section, headed by its shorthand, because Read offsets are per file. An include that fails is named in the context.
  - Per file, the outline shows:
    - the URI, once;
    - symbols grouped by kind and visibility. A file with several classes is grouped by class first, each class with its definition and implementation ranges; symbols without a class go under `(file level)`;
    - names A-Z;
    - `start-end (lines)` for each body, forms, function modules, modules and event blocks included (an event block's range is its statement line, as the ADT LS gives it);
    - the five largest bodies;
    - one-line declarations as name lists;
    - macros, listed even without a range.
- `query` filters (on the ADT MCP server's side for classes and interfaces): leading `kind:<kind>[,<kind>]` terms (`class`, `testclass`, `method`, `testmethod`, `type`, …; `form`, `function`, `module` and `eventblock` only outside classes and interfaces, where they are refused with the kinds a class has) and a case-insensitive name regex, e.g. `kind:testmethod` or `kind:method ^get_`.
- On an AFF JSON file (the ADT MCP server has no outline for those) the JSON skeleton described under [mentions](../README.md#abap-mentions).
- A partial `Read` of a JSON file says it isn't valid JSON on its own and where in the structure it starts and ends (`messages[23] of 900`).
- `findReferences`, and `goToDefinition` with several definitions, list hits like this:
  - files grouped by package;
  - each file named by its AFF file name shorthand (`abap:zcl_foo.clas.abap`), or by its full URI when another hit file has the same name or it is on another destination;
  - `line:character` positions in line order, with `(lines a-b)` only for multi-line spans.

  A single definition reads as native's `Defined in abap:<file>:L:C`, with its package (and lines) on the next line.
- `findReferences` also names each hit's kind, from the statement at its line. It reads the first 100 hit files, 8 at a time.
  - `(declaration)`, `(implementation)`, `(redefinition)` and `(package interface)` follow the positions.
  - A line under the header counts every kind: `1 declaration, 6 implementations, 80 calls, …`.
  - `NEW x( )`, which ADT reports twice (at `NEW` and at the name), counts once.
- `goToImplementation` on a method (its declaration, an implementation or a call) lists the `METHOD` bodies that implement or redefine it. The context says which source it used:
  - on a call: the definitions ADT returns there (the declaration plus the implementations it knows);
  - elsewhere: the first call among its references;
  - with no call among the references: the bodies among them.
- `hover` starts with native's `Hover info at L:C:`.
- Empty results use native's sentences with ADT in place of the language server.
- A `character` off an identifier (a blank, the line start, a bracket, a statement keyword such as `CLASS` or `TYPE`, which ADT has no answer for) moves to the nearest identifier on the line, or to the one `query` names, and the context says so; a column past the end of the line is refused.
