// Operations behind the hooks: each takes the tool input and returns the built-in tool's result shape
// ({ result, context }) or throws. register.ts maps throws to { deny } and never falls through to disk.
import type { EngineInterface } from 'claude-code';
import { remoteUri, fileUri, nameReference, lspPosition, functionGroupOfMain, type ObjectIdentifier } from './core/uri.ts';
import { readOptions, readWindow, readMetadata, type ReadOptions } from './core/read.ts';
import { type Mention, type MentionAttached, MENTION_BYTES, MENTION_LINES, mentionContext, mentionOutlineContext, mentionSkeletonContext, mentionSize, attachedWhole, attachedRange, attachedOutline, attachedSkeleton, attachedPartial } from './core/mention.ts';
import { isJsonFile, jsonSkeleton, skeletonLegend, jsonPathAt } from './core/json-skeleton.ts';
import { grepOptions, grepSource, type GrepOptions } from './core/grep.ts';
import { globQuery, globResult, globScopeNote, GLOB_LIMIT, wildcard } from './core/glob.ts';
import { typeCode } from './core/objects.ts';
import { type VersionState, versionNote } from './core/version.ts';
import { isRepositoryPath, repositoryGrepOptions, parseSourceSearch, hitFiles, hitObject, locationResult, repositorySourceResult, searchProperties, type Hit, type GrepScope, type RepositoryGrepOptions, type RepositoryGrepOutcome } from './core/repo-grep.ts';
import { Evidence, replacementRanges, replacedRanges, wholeFile, sha256 } from './core/evidence.ts';
import { structuredPatch } from './core/patch.ts';
import { formatLsp, formatFiles, formatWorkspaceSymbols, fileShorthand, symbolFilter, filterLabel, nonAdtDevKinds, ADT_DEV_KINDS, type AdtSymbol, type SymbolFilter, type LocationExtras } from './core/lsp-format.ts';
import { locationHits, kindedHits, kindSummary, memberName, firstCall, type LocationHit, type KindedHit } from './core/where-used.ts';
import { sourceLines } from './core/lines.ts';
import { lsSymbols, adtDevOutlines } from './core/ls-symbols.ts';
import { snapCursor } from './core/cursor.ts';
import { SessionCache } from './core/cache.ts';
import { objectKey } from './core/session-info.ts';
import { type Finding, parseCheck, diagnosticsContext } from './core/diagnostics.ts';
import { type Config, resolveOne, fullSource, saveEdit, check, searchObjects, documentSymbols, classIncludes, listObjects, objectFiles } from './adt/source.ts';
import { type WriteTarget, type WriteType, MAX_DESCRIPTION, isCanonicalPath, writeTarget, requireDeclared, requireShorttext, isLocalPackage, transportRefusal, recordedRefusal, type TransportChoice } from './core/create.ts';
import { objectExists, validateCreation, transportChoice, createTransport, createObject } from './adt/create.ts';
import { type Sidecar, sidecarRequest, SIDECAR_TIMEOUT_MS } from './adt/ls-client.ts';
import type { KeyedLock } from './core/locks.ts';

// inactive: URIs saved by Edit in this session and not seen active since, with the object each belongs to.
// locks: per URI, held by Edit and by a cache miss that fetches and stores that URI's source.
export type Session = { config: Config; evidence: Evidence; sidecar: Sidecar; cache: SessionCache; inactive: Map<string, string>; locks: KeyedLock };
// findings: an Edit's syntax check, parsed; register.ts keeps them for the result row and never passes them on.
export type Answer = { result: unknown; context?: string[]; findings?: Finding[] };

const RUN_OUTPUT_BYTES = 32 * 1024;
const LSP_METHODS: Record<string, string> = {
  goToDefinition: 'textDocument/definition', hover: 'textDocument/hover', findReferences: 'textDocument/references',
};

/** A canonical URI from a canonical path or a name shorthand. */
export async function target($: EngineInterface, session: Session, path: unknown): Promise<string> {
  if (typeof path !== 'string') throw new Error('An abap: path is required');
  const name: ObjectIdentifier | undefined = nameReference(path);
  if (!name) return remoteUri(path, session.config.destination);
  const cached = session.cache.uriFor(name);
  if (cached) return cached;
  const uri = await resolveOne($, session.config, name);
  session.cache.rememberUri(name, uri);
  return uri;
}

/**
 * The saved source for Read, Grep and LSP, and whether it is the active one: from the session cache within its
 * TTL, else fetched and cached. The active version is read alongside, so the comparison costs no extra wait.
 */
async function cachedSource($: EngineInterface, session: Session, uri: string): Promise<{ content: string; version: VersionState }> {
  // A hit needs no lock, unless an Edit of this URI is under way: then the Read waits for it and sees the save.
  const hit = session.locks.held(uri) ? undefined : fromCache(session, uri);
  if (hit) return hit;
  // A miss fetches under the URI's lock, so a fetch that started before an Edit can't store the old text after it.
  return session.locks.run(uri, () => fetchSource($, session, uri));
}

function fromCache(session: Session, uri: string): { content: string; version: VersionState } | undefined {
  const cached = session.cache.source(uri);
  return cached === undefined ? undefined : { content: cached, version: session.cache.version(uri) ?? 'unknown' };
}

async function fetchSource($: EngineInterface, session: Session, uri: string): Promise<{ content: string; version: VersionState }> {
  const hit = fromCache(session, uri);
  if (hit) return hit;
  // ADT answers an INACTIVE read with the active source when nothing waits for activation, so equal texts
  // mean saved = active. An unreadable active version (never activated) leaves it unknown. The ACTIVE text is
  // downloaded alongside unless this URI's saved text was last found active: then only an unchanged text is awaited.
  const activeText = () => fullSource($, session.config, uri, 'ACTIVE').then(text => text, () => undefined);
  const known = session.cache.activeHash(uri);
  const active = known === undefined ? activeText() : undefined;
  const content = await fullSource($, session.config, uri);
  const hash = await sha256(content);
  const text = known === hash ? content : await (active ?? activeText());
  const version: VersionState = text === undefined ? 'unknown' : text === content ? 'active' : 'inactive';
  session.cache.rememberSource(uri, content, version);
  session.cache.rememberActive(uri, version === 'active' ? hash : undefined);
  // Saved = active: whatever this session saved there has been activated since (here or elsewhere).
  if (version === 'active') session.inactive.delete(uri);
  return { content, version };
}

function canonicalOnly(path: unknown, destination: string, tool: string): string {
  if (typeof path !== 'string') throw new Error('An abap: path is required');
  if (nameReference(path)) throw new Error(`${tool} needs the canonical abap:/repotree-v1/… URI. Read or Grep abap:<NAME> first; its result reports the URI.`);
  return remoteUri(path, destination);
}

/**
 * The symbols of a file, and for a class main file also of its includes (test classes, local classes), fetched in
 * parallel. `failed` names what could not be read, so an outline that misses a file says so instead of looking complete.
 */
async function outline($: EngineInterface, session: Session, uri: string, filter?: SymbolFilter): Promise<{ files: { uri: string; symbols: AdtSymbol[] }[]; failed: string[] }> {
  const symbols = (file: string) => documentSymbols($, session.config, file, filter);
  const foreign = adtDevOutlines(uri) ? nonAdtDevKinds(filter) : [];
  if (foreign.length) throw new Error(`kind:${foreign.join(',')} is not in a class or interface outline (programs, function modules and function group includes have it). Kinds of a class or interface: ${ADT_DEV_KINDS.join(', ')}.`);
  if (!adtDevOutlines(uri)) return { files: [{ uri, symbols: await languageServerSymbols($, session, uri, filter) }], failed: [] };
  if (!/\.clas\.abap$/i.test(uri)) return { files: [{ uri, symbols: await symbols(uri) }], failed: [] };
  const includes = () => cachedFiles(session, uri, () => classIncludes($, session.config, uri));
  const [main, listed] = await Promise.all([symbols(uri), includes().then(files => files, () => undefined)]);
  if (!listed) return { files: [{ uri, symbols: main }], failed: ['the list of its includes'] };
  const read = await Promise.all(listed.map(file => symbols(file).then(found => ({ uri: file, symbols: found }), () => ({ uri: file, symbols: undefined }))));
  return {
    files: [{ uri, symbols: main }, ...read.filter((file): file is { uri: string; symbols: AdtSymbol[] } => file.symbols !== undefined)],
    failed: read.filter(file => file.symbols === undefined).map(file => fileShorthand(file.uri)),
  };
}

/**
 * The outline of an ABAP source adt-dev has none for (programs, function modules, function group includes): the ADT
 * LS's document symbols for the saved source, in adt-dev's shape. ADT 1.2.1's adt-dev outlines classes and interfaces
 * only, and gives a program's symbols without line ranges.
 */
async function languageServerSymbols($: EngineInterface, session: Session, uri: string, filter?: SymbolFilter): Promise<AdtSymbol[]> {
  const { content } = await cachedSource($, session, uri);
  const value = await sidecarRequest($, session.config, session.sidecar, { op: 'lsp', uri, method: 'textDocument/documentSymbol', content, languageId: 'abap' }, { timeoutMs: SIDECAR_TIMEOUT_MS });
  return lsSymbols(value, content, filter);
}

/** An object's other files for its main file URI, listed once per session (ADT lists them whatever the source holds). */
async function cachedFiles(session: Session, uri: string, list: () => Promise<string[]>): Promise<string[]> {
  const cached = session.cache.includes(uri);
  if (cached) return cached;
  const files = await list();
  session.cache.rememberIncludes(uri, files);
  return files;
}

const missedNote = (failed: string[]) => `Not in this outline: ${failed.join(', ')} (adt-dev failed); Grep or Read ${failed.length === 1 ? 'it' : 'them'} directly.`;

export async function read($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  const options = readOptions(input);
  // Models sometimes pass Grep's path to Read; the hook matched on it, so honour it.
  const uri = await target($, session, input.file_path ?? input.path);
  const { content, version } = await cachedSource($, session, uri);
  const window = readWindow(content, options);
  if (window.lines.length) await session.evidence.record(uri, content, window.start, window.end);
  const context = [`Remote ABAP source (${session.config.destination}).\nURI: ${uri}\n${versionNote(version)}\n${readMetadata(window, options)}\nLine-number prefixes are display only, not part of old_string.`];
  // As native: truncatedByTokenCap marks a window the size budget cut, not the line limit (it changes no text).
  const json = jsonWindowNote(uri, content, window);
  if (json) context.push(json);
  // A long ABAP file takes many windows to read through; its outline says where each body starts.
  if (!window.eof && window.totalLines > MENTION_LINES && uri.endsWith('.abap')) {
    context.push(`Large object (${window.totalLines.toLocaleString('en-US')} lines): LSP documentSymbol gives each body's lines; query narrows it, e.g. "^get_" or "kind:method".`);
  }
  return {
    result: { type: 'text', file: { filePath: uri, content: window.content, numLines: window.lines.length, startLine: window.start, totalLines: window.totalLines, ...(window.cause === 'output byte limit' ? { truncatedByTokenCap: true } : {}) } },
    context,
  };
}

/** For a partial window of a JSON file: that it is not valid JSON alone, and where in the structure it starts and ends. */
function jsonWindowNote(uri: string, content: string, window: { start: number; end: number; eof: boolean; lines: string[] }): string | undefined {
  if (!isJsonFile(uri) || !window.lines.length || (window.start === 1 && window.eof)) return undefined;
  const at = (line: number) => jsonPathAt(content, line) ?? 'the top level';
  return `JSON window, not valid JSON on its own: line ${window.start} is in ${at(window.start)}, line ${window.end} in ${at(window.end)}. LSP documentSymbol gives the whole document as a skeleton.`;
}

/** The class outline within the mention budget: include sections are dropped from the end until it fits. */
function fittedOutline(uri: string, files: { uri: string; symbols: AdtSymbol[] }[]): { result: string; resultCount: number; left: string[] } {
  const encoder = new TextEncoder();
  for (let kept = files.length; kept >= 1; kept--) {
    const formatted = formatFiles(uri, files.slice(0, kept));
    const left = files.slice(kept).filter(file => file.symbols.length).map(file => fileShorthand(file.uri));
    if (kept === 1 || encoder.encode(formatted.result).length <= MENTION_BYTES) return { result: formatted.result, resultCount: formatted.resultCount, left };
  }
  return { result: '', resultCount: 0, left: [] };
}

/**
 * What an @abap: mention attaches: the whole object when it fits MENTION_LINES / MENTION_BYTES (recorded as read),
 * else its documentSymbol outline (nothing recorded); a #L range as mentioned. Only an object without an outline
 * falls back to its first window. `attached` says which, for the model's block and the person's prompt row.
 */
export async function mention($: EngineInterface, session: Session, mentioned: string, wanted: Mention): Promise<{ context: string; attached: MentionAttached }> {
  const uri = await target($, session, wanted.path);
  const { content, version } = await cachedSource($, session, uri);
  const options: ReadOptions = { offset: wanted.offset, limit: wanted.limit ?? MENTION_LINES, allowLarge: false, budget: MENTION_BYTES };
  const window = readWindow(content, options);
  const size = mentionSize(content, window.totalLines);
  const note = versionNote(version), destination = session.config.destination;
  const whole = wanted.limit === null && window.start === 1 && window.eof;
  let reason = 'adt-dev returned no outline for it';
  if (wanted.limit === null && !whole && isJsonFile(uri)) {
    // adt-dev has no outline for AFF JSON (message classes, enhancements, …): a skeleton that is still valid JSON.
    const found = jsonSkeleton(content, MENTION_BYTES);
    if (found) {
      const attached = attachedSkeleton(size);
      return { context: mentionSkeletonContext(mentioned, destination, uri, note, attached, skeletonLegend(found), found.skeleton), attached };
    }
    reason = 'it is not valid JSON, or even its skeleton is over the limit';
  } else if (wanted.limit === null && !whole) {
    try {
      const found = await outline($, session, uri);
      const fitted = fittedOutline(uri, found.files);
      if (fitted.resultCount) {
        const attached = attachedOutline(size);
        const notes = [...(fitted.left.length ? [`Left out to stay within ${MENTION_BYTES / 1024} KiB: ${fitted.left.join(', ')}; LSP documentSymbol on them gives their outline.`] : []), ...(found.failed.length ? [missedNote(found.failed)] : [])];
        return { context: mentionOutlineContext(mentioned, destination, uri, note, attached, [fitted.result, ...notes].join('\n\n')), attached };
      }
    } catch (error) { reason = `its outline failed (${(error as Error).message.split('\n')[0]})`; }
  }
  if (window.lines.length) await session.evidence.record(uri, content, window.start, window.end);
  const attached = whole ? attachedWhole(size)
    : wanted.limit !== null ? attachedRange(window.start, window.end, size)
    : attachedPartial(window.start, window.end, size, reason);
  return { context: mentionContext(mentioned, destination, uri, note, attached, readMetadata(window, options), window), attached };
}

export async function grep($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Answer> {
  if (isRepositoryPath(input.path)) return repositoryGrep($, session, input, signal);
  const options = grepOptions(input);
  const uri = await target($, session, input.path);
  // abap:<GROUP>.FUGR names the whole function group, but resolves to its main program (INCLUDE lines only).
  const group = typeof input.path === 'string' && nameReference(input.path) ? functionGroupOfMain(uri) : undefined;
  if (group) return functionGroupGrep($, session, input, options, uri, group);
  const { content, version } = await cachedSource($, session, uri);
  const found = grepSource(content, uri, options);
  for (const [start, end] of found.blocks) await session.evidence.record(uri, content, start, end);
  const notes = [`Remote ABAP source (${session.config.destination}).`, `URI: ${uri}`, versionNote(version), `Matching lines: ${found.matchingLines} of ${found.totalLines}`,
    caseNote(options.ignoreCase)];
  if (options.mode === 'content') {
    if (found.deliveredItems! < found.totalItems!) {
      notes.push(`Shown output lines ${options.offset + 1}-${options.offset + found.deliveredItems!} of ${found.totalItems}${found.cut ? ' (character budget)' : ''}. Continue: offset=${options.offset + found.deliveredItems!}.`);
    }
    notes.push(found.blocks.length ? 'Shown full lines count as read for Edit.' : 'No full lines shown, so nothing counts as read for Edit.');
  }
  return { result: found.result, context: [notes.join('\n')] };
}

const caseNote = (ignoreCase: boolean) => ignoreCase ? 'Case-insensitive (ABAP); pass -i: false for exact case.' : 'Exact case (-i: false).';

/** "Found …" for a Grep over several files and, when it was paged, where to continue. */
function foundNotes(found: RepositoryGrepOutcome, offset: number): string[] {
  const notes = [`Found ${found.matchingLines} matching line${found.matchingLines === 1 ? '' : 's'} in ${found.files} file${found.files === 1 ? '' : 's'}.`];
  if (found.shown < found.total - offset) notes.push(`Shown items ${offset + 1}-${offset + found.shown} of ${found.total}${found.cut ? ' (character budget)' : ''}. Continue: offset=${offset + found.shown}.`);
  return notes;
}

type FetchedSource = { uri: string; content: string; version: VersionState };

/** Full sources of several files, `batch` at a time; the files adt-dev failed to read are named, not thrown. */
async function fetchSources($: EngineInterface, session: Session, uris: string[], batch = uris.length): Promise<{ files: FetchedSource[]; failed: string[] }> {
  const sources: (FetchedSource | undefined)[] = [];
  for (const part of chunks(uris, Math.max(batch, 1))) {
    sources.push(...await Promise.all(part.map(uri => cachedSource($, session, uri).then(({ content, version }) => ({ uri, content, version }), () => undefined))));
  }
  return { files: sources.filter((file): file is FetchedSource => file !== undefined), failed: uris.filter((_, index) => !sources[index]) };
}

// Source files of one function group fetched at a time: SEOK has 120.
const GROUP_FETCHES = 8;

/**
 * Grep on abap:<GROUP>.FUGR: every source file of the function group (main program, function modules, includes) from
 * abap_object_list_file_uris, in ripgrep's multi-file form. Like a directory: files_with_matches unless output_mode says.
 */
async function functionGroupGrep($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>, paging: GrepOptions, main: string, group: string): Promise<Answer> {
  const mode = (input.output_mode ?? 'files_with_matches') as RepositoryGrepOptions['mode'];
  const sourceGrep = grepOptions({ ...input, output_mode: mode, head_limit: 0, offset: 0 });
  const files = await cachedFiles(session, main, async () => (await objectFiles($, session.config, main)).filter(file => /\.abap$/i.test(file)));
  const { files: read, failed } = await fetchSources($, session, files, GROUP_FETCHES);
  const options = { mode, headLimit: paging.headLimit, offset: paging.offset, sourceGrep };
  const found = repositorySourceResult(read, options);
  for (const file of read) for (const [start, end] of found.blocks.get(file.uri) ?? []) await session.evidence.record(file.uri, file.content, start, end);
  const [foundNote, pagingNote] = foundNotes(found, options.offset);
  const notes = [`Remote ABAP function group ${group} (${session.config.destination}): ${read.length} source files searched (main program, function modules, includes), saved source.`,
    foundNote!, caseNote(sourceGrep.ignoreCase)];
  const inactive = read.filter(file => file.version === 'inactive').map(file => fileShorthand(file.uri));
  if (inactive.length) notes.push(`Saved changes not yet activated in: ${inactive.join(', ')}.`);
  if (pagingNote) notes.push(pagingNote);
  if (mode === 'files_with_matches') notes.push('Pass output_mode: "content" for the matching lines.');
  if (mode === 'content') notes.push(found.blocks.size ? 'Shown full lines count as read for Edit, per file.' : 'No full lines shown, so nothing counts as read for Edit.');
  if (failed.length) notes.push(`Not searched (adt-dev failed to read them): ${failed.map(uri => fileShorthand(uri)).join(', ')}. Grep them one by one.`);
  return { result: found.result, context: [notes.join('\n')] };
}

/**
 * Grep with path abap: or abap:*: ADT's source search per literal term (through the sidecar's language server), then the
 * hit files grepped with the real pattern. Name patterns in glob are resolved through the object search first. A
 * pattern of plain identifiers in files_with_matches or count mode is answered from the locations alone; otherwise the
 * first REPO_FILES hit files are fetched in full, which also gives context lines and multiline.
 */
async function repositoryGrep($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Answer> {
  const options = repositoryGrepOptions(input);
  const notes: string[] = [];
  let filters = [options.filter];
  if (options.scope.objects.length) {
    const resolved = await resolveNamePatterns($, session, options.scope);
    const label = options.scope.objects.map(object => object.pattern.toLowerCase() + (object.type ? `.${object.type}` : '')).join(', ');
    notes.push(`glob ${label} names ${resolved.names.length} object${resolved.names.length === 1 ? '' : 's'}${resolved.names.length ? ` (${resolved.names.slice(0, 10).join(', ')}${resolved.names.length > 10 ? ', …' : ''})` : ''}.`);
    if (resolved.truncated) notes.push(`The object search returns at most ${GLOB_LIMIT} objects and reached that for ${resolved.truncated.join(', ')}: objects past them were not searched; narrow the name pattern.`);
    if (!resolved.names.length) {
      return { result: locationResult(new Map(), options).result, context: [`Repository-wide Grep (${session.config.destination}): no object matches glob ${label}${options.scope.packages.length ? ` in ${options.scope.packages.join(', ')}` : ''}, so nothing was searched. Glob abap: with that pattern lists objects by name.`] };
    }
    filters = chunks(resolved.names, OBJECT_FILTER_NAMES).map(names => searchProperties(options.scope, names));
  }
  const hits: Hit[] = [];
  for (const filter of filters) for (const term of options.terms) {
    const value = await sidecarRequest($, session.config, session.sidecar, { op: 'sourceSearch', searchString: term, maxResults: SEARCH_RESULTS, ...(filter ? { searchProperties: filter } : {}) },
      { timeoutMs: SIDECAR_TIMEOUT_MS, signal });
    hits.push(...parseSourceSearch(value, uri => fileUri(uri, session.config.destination)).hits);
  }
  const files = hitFiles(hits, options.scope);
  const objects = new Set([...files.keys()].map(hitObject));
  const where = options.filter || options.scope.objects.length ? ` with ${[options.filter, options.scope.objects.length ? '#object:<those names>' : ''].filter(Boolean).join(' ')}` : ' in the whole system';
  const includes = options.scope.includes.length ? `, kept in ${options.scope.includes.map(include => `.clas.${include}.abap`).join(', ')} files` : '';
  notes.unshift(`Repository-wide Grep (${session.config.destination}) through ADT source search for ${options.terms.map(term => JSON.stringify(term)).join(', ')}${where}${includes}: ${files.size} file${files.size === 1 ? '' : 's'} in ${objects.size} object${objects.size === 1 ? '' : 's'} contain${files.size === 1 ? 's' : ''} a term.`);
  // ADT answers one page and says nothing when there is more (hasMore stays false): on a test system a term used across the
  // system came back as about 40 files, while one type alone had more.
  if (objects.size >= LIKELY_CAPPED) notes.push(`ADT's source search returns one page of results and does not say whether there are more: with ${objects.size} objects this result is probably incomplete. Narrow with glob (a package, object name patterns, *.<type>) or type, and search again.`);
  if (options.literal && options.mode !== 'content') {
    const found = locationResult(files, options);
    notes.push(...foundNotes(found, options.offset));
    notes.push('From ADT\'s search locations (saved source); nothing was read, so nothing counts as read for Edit. Pass output_mode: "content" for the lines.');
    return { result: found.result, context: [notes.join('\n')] };
  }
  const uris = [...files.keys()];
  const { files: read, failed } = await fetchSources($, session, uris.slice(0, REPO_FILES), REPO_FETCHES);
  const found = repositorySourceResult(read, options);
  for (const file of read) for (const [start, end] of found.blocks.get(file.uri) ?? []) await session.evidence.record(file.uri, file.content, start, end);
  notes.push(...foundNotes(found, options.offset));
  notes.push(`The pattern was matched in the full saved source of ${read.length} hit file${read.length === 1 ? '' : 's'}${options.ignoreCase ? ' (case-insensitive; -i: false for exact case)' : ' (exact case)'}.`);
  if (options.mode === 'content') notes.push(found.blocks.size ? 'Shown full lines count as read for Edit, per file.' : 'No full lines shown, so nothing counts as read for Edit.');
  const skipped = uris.slice(REPO_FILES);
  if (skipped.length) notes.push(`Not searched (past the first ${REPO_FILES} hit files): ${skipped.map(uri => fileShorthand(uri)).join(', ')}. Narrow with glob, or Grep them one by one.`);
  if (failed.length) notes.push(`Not searched (adt-dev failed to read them): ${failed.map(uri => fileShorthand(uri)).join(', ')}. Grep them one by one.`);
  return { result: found.result, context: [notes.join('\n')] };
}

// maxResults for ADT's source search; ADT 1.2.1 answers its one page whatever is asked (a test system, 2026-12-21).
const SEARCH_RESULTS = 1000;
// Distinct objects from which a source search result is probably cut off: ADT's page held about 40-50 files on a test system.
const LIKELY_CAPPED = 30;
// Hit files a repository Grep fetches in full to match the pattern, and how many at a time.
const REPO_FILES = 40;
const REPO_FETCHES = 8;
// Exact names per #object: filter; ADT took all 50 of one object search in one filter (a test system, 2026-12-11).
const OBJECT_FILTER_NAMES = 50;
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

/** The exact object names glob's name patterns stand for, from the object search (in the scope's packages). */
async function resolveNamePatterns($: EngineInterface, session: Session, scope: GrepScope): Promise<{ names: string[]; truncated?: string[] }> {
  const found = await Promise.all(scope.objects.map(object => listObjects($, session.config, object.pattern, object.type ? [object.type.toUpperCase()] : [], scope.packages)));
  const names = new Set<string>();
  const truncated: string[] = [];
  found.forEach((rows, index) => {
    const object = scope.objects[index]!;
    if (rows.length >= GLOB_LIMIT) truncated.push(object.pattern.toLowerCase());
    for (const row of rows) {
      const type = typeCode(row.type);
      if (type === 'APIS' || type === 'DEVC' || !object.name.test(row.name) || (object.type && type !== object.type.toUpperCase())) continue;
      names.add(row.name.toUpperCase());
    }
  });
  return { names: [...names].sort(), ...(truncated.length ? { truncated } : {}) };
}

/** Glob with path abap: or abap:<PACKAGE>: objects by name through ADT's object search. */
export async function glob($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  const started = Date.now();
  const query = globQuery(input);
  // ADT's search covers subpackages but names no package per object: list the scope's packages alongside.
  const [found, packages] = await Promise.all([
    listObjects($, session.config, query.adtPattern, query.objectType ? [query.objectType] : [], query.packages),
    query.packages.length ? listObjects($, session.config, '*', ['DEVC'], query.packages).catch(() => undefined) : undefined,
  ]);
  const result = globResult(found, query, Date.now() - started);
  const scope = globScopeNote(query.packages[0], packages);
  const notes = [`Remote ABAP objects (${session.config.destination}) ${scope.where}, by name through ADT object search.`, ...(scope.hint ? [scope.hint] : []),
    'Each entry is abap:<NAME>.<TYPE>: Read it (the result reports its canonical URI), Grep it, or use it in LSP. Class includes are abap:<name>.clas.<testclasses|definitions|implementations|macros|localtypes>.abap.'];
  if (result.truncated) notes.push('ADT returns at most 50 objects and this search reached that: narrow the name pattern, add a type (e.g. *.clas), or name a subpackage.');
  return { result, context: [notes.join('\n')] };
}

export async function edit($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  const { old_string: oldString, new_string: newString, replace_all: replaceAll = false } = input;
  if (typeof oldString !== 'string' || typeof newString !== 'string' || oldString === newString) throw new Error('Edit needs different old_string and new_string');
  const uri = canonicalOnly(input.file_path, session.config.destination, 'Edit');
  const replaceAllFlag = typeof replaceAll === 'boolean' ? replaceAll : false;
  return session.locks.run(uri, () => save($, session, uri, oldString, newString, replaceAllFlag));
}

/** Edit under its URI's lock: read, check the evidence, save, read back, check syntax. */
async function save($: EngineInterface, session: Session, uri: string, oldString: string, newString: string, replaceAll: boolean): Promise<Answer> {
  const before = await fullSource($, session.config, uri);
  const ranges = replacementRanges(before, oldString);
  if (!ranges.length || (!replaceAll && ranges.length !== 1)) {
    throw new Error(`old_string matched ${ranges.length} times. Give more unique context, or replace_all after showing every occurrence.`);
  }
  await session.evidence.require(uri, before, oldString === before ? wholeFile(before) : ranges);
  const expected = replaceAll ? before.replaceAll(oldString, () => newString) : before.replace(oldString, () => newString);
  // From dispatch on, a failure may still mean a save: shown source no longer counts.
  session.evidence.invalidate(uri);
  session.cache.invalidate(uri);
  try { await saveEdit($, session.config, uri, oldString, newString, replaceAll); }
  catch (error) {
    throw new Error(`Saving may or may not have happened: ${(error as Error).message}. Read the lines again to see the saved state before another Edit.`);
  }
  session.inactive.set(uri, objectKey({ uri }) ?? uri);
  const saved = await afterSave($, session, uri, expected, replacedRanges(before, oldString, newString, replaceAll), {
    lead: 'Saved to SAP (not activated).',
    shown: 'The replaced lines count as shown for the next Edit; other lines of this object need a Read or Grep first.',
  });
  return {
    result: { filePath: uri, oldString, newString, originalFile: before, structuredPatch: structuredPatch(before, saved.after), userModified: false, replaceAll },
    context: saved.context,
    ...(saved.findings?.length ? { findings: saved.findings } : {}),
  };
}

/**
 * What Edit and Write do once the source is saved: read it back; when it is exactly what was submitted, record
 * `shown` (lines of `expected`) as shown and cache it as the inactive source; then syntax-check. Never activates.
 */
async function afterSave($: EngineInterface, session: Session, uri: string, expected: string, shown: [number, number][], notes: { lead: string; shown: string }): Promise<{ after: string; context: string[]; findings?: Finding[] }> {
  const context: string[] = [];
  let after = expected;
  try {
    after = await fullSource($, session.config, uri);
    if (after === expected) {
      // The readback is exactly what was submitted: the saved lines are known, so they count as shown.
      for (const [start, end] of shown) await session.evidence.record(uri, after, start, end);
      session.cache.rememberSource(uri, after, 'inactive');
      context.push(`${notes.lead} ${notes.shown}`);
    } else {
      context.push(`${notes.lead} The saved source differs from the submitted text (ADT normalized it); Read or Grep the range before the next Edit.`);
    }
  } catch (error) { context.push(`${notes.lead} Readback failed (${(error as Error).message}); Read or Grep the lines again before the next Edit.`); }
  // adt-dev's check of the whole object; on ADT 1.2.1 it reports errors only.
  let findings: Finding[] | undefined;
  try {
    const text = await check($, session.config, uri);
    findings = parseCheck(text);
    context.push(findings ? diagnosticsContext(findings, uri, session.config.destination) : `Syntax check after save:\n${text}`);
  }
  catch (error) { context.push(`Syntax check failed to run (${(error as Error).message}); the source is saved.`); }
  return { after, context, ...(findings ? { findings } : {}) };
}

/**
 * Write on an abap: path. abap:<PACKAGE>/<name>.<type>.abap creates a class, interface or program (or overwrites it
 * when it exists there); a canonical URI or abap:<name>.<type>.abap overwrites an existing object. Overwriting needs
 * the whole current source shown, as a local Write needs a prior Read. Never activates.
 */
export async function write($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  const { content, file_path: path } = input;
  if (typeof content !== 'string') throw new Error('Write needs content');
  if (typeof path !== 'string') throw new Error('An abap: path is required');
  if (isCanonicalPath(path)) {
    const uri = remoteUri(path, session.config.destination);
    return session.locks.run(uri, () => overwrite($, session, uri, content));
  }
  const wanted = writeTarget(path);
  requireDeclared(content, wanted.name, wanted.type);
  // Two Writes of one object queue, so the second sees what the first created.
  return session.locks.run(`write:${wanted.file}`, async () => {
    if (await objectExists($, session.config, wanted.name, wanted.type)) {
      if (wanted.package && !await objectExists($, session.config, wanted.name, wanted.type, wanted.package)) {
        throw new Error(`${wanted.name} already exists, but not in package ${wanted.package}; Write does not move objects. Read abap:${wanted.file} for its URI.`);
      }
      const uri = await target($, session, `abap:${wanted.file}`);
      return session.locks.run(uri, () => overwrite($, session, uri, content));
    }
    if (!wanted.package) throw new Error(`${wanted.name} does not exist on ${session.config.destination}. To create it, name its package: abap:<PACKAGE>/${wanted.file}, e.g. abap:$TMP/${wanted.file}.`);
    return create($, session, { ...wanted, package: wanted.package }, content);
  });
}

/** Write over an existing object, under its URI's lock: like an Edit of the whole source. */
async function overwrite($: EngineInterface, session: Session, uri: string, content: string): Promise<Answer> {
  const before = await fullSource($, session.config, uri);
  try { await session.evidence.require(uri, before, wholeFile(before)); }
  catch (error) { throw new Error(`${(error as Error).message} Write replaces the whole object, so all of it must have been shown: Read it fully first, or use Edit for a part.`); }
  if (before === content) {
    return { result: { type: 'update', filePath: uri, content, structuredPatch: [], originalFile: before }, context: ['The content equals the saved source; nothing was saved.'] };
  }
  session.evidence.invalidate(uri);
  session.cache.invalidate(uri);
  try { await saveEdit($, session.config, uri, before, content, false); }
  catch (error) {
    throw new Error(`Saving may or may not have happened: ${(error as Error).message}. Read the object again to see the saved state before another Write.`);
  }
  session.inactive.set(uri, objectKey({ uri }) ?? uri);
  const saved = await afterSave($, session, uri, content, wholeFile(content), {
    lead: 'Overwritten in SAP (not activated).', shown: 'The whole object counts as shown for the next Edit or Write.',
  });
  return {
    result: { type: 'update', filePath: uri, content, structuredPatch: structuredPatch(before, saved.after), originalFile: before },
    context: [`URI: ${uri}`, ...saved.context],
    ...(saved.findings?.length ? { findings: saved.findings } : {}),
  };
}

/** A new class, interface or program: validate, pick the transport, create, then replace the template with the content. */
async function create($: EngineInterface, session: Session, wanted: WriteTarget & { package: string }, content: string): Promise<Answer> {
  const object = { name: wanted.name, type: wanted.type, package: wanted.package, description: requireShorttext(content, wanted.type) };
  try { await validateCreation($, session.config, object); }
  catch (error) { throw new Error(`ADT refused to create ${object.name}: ${(error as Error).message}. Nothing was created.`); }
  const transport = await creationTransport($, session, object);
  const where = `package ${object.package} (${transport ? `recorded in ${transport}` : 'local, no transport'})`;
  let uri: string;
  try { uri = await createObject($, session.config, object, transport); }
  catch (error) {
    throw new Error(`Creating ${object.name} may or may not have happened: ${(error as Error).message}. Glob abap:${object.package} with pattern ${wanted.file.replace(/\.abap$/, '')} (or Read abap:${wanted.file}) before trying again.`);
  }
  // From here the object exists: every failure says so and names it. Nothing is deleted automatically.
  session.cache.rememberUri({ affFileName: wanted.file }, uri);
  session.cache.rememberUri({ objectName: object.name, objectType: object.type.aff.toUpperCase() }, uri);
  session.inactive.set(uri, objectKey({ uri }) ?? uri);
  let template: string;
  try { template = await fullSource($, session.config, uri); }
  catch (error) { throw new Error(`Created ${object.name} in ${where} at ${uri}, but reading its template source failed: ${(error as Error).message}. Read it, then Write that URI again.`); }
  if (template !== content) {
    try { await saveEdit($, { ...session.config, transportNumber: transport || undefined }, uri, template, content, false); }
    catch (error) {
      throw new Error(`Created ${object.name} in ${where} at ${uri}, but saving the content may have failed (${(error as Error).message}); it may still hold ADT's template. Read it, then Write that URI again.`);
    }
  }
  const saved = await afterSave($, session, uri, content, wholeFile(content), {
    lead: `Created ${object.type.label} ${object.name} in ${where} and saved the content; not activated.`,
    shown: 'The whole object counts as shown for the next Edit or Write.',
  });
  return {
    result: { type: 'create', filePath: uri, content, structuredPatch: [], originalFile: null },
    context: [`URI: ${uri}`, ...saved.context],
    ...(saved.findings?.length ? { findings: saved.findings } : {}),
  };
}

/**
 * The request a creation records in, decided as adt-dev decides it: CTS's transport check for this object in this package.
 * '' when CTS records nothing (a local package, or a package or system without recording); otherwise, with
 * writeTransportable on, the session's request when ADT offers it, else a refusal listing the choices.
 */
async function creationTransport($: EngineInterface, session: Session, object: { name: string; type: WriteType; package: string }): Promise<string> {
  let choice: TransportChoice;
  try { choice = await transportChoice($, session.config, object); }
  catch (error) { throw new Error(`ADT's transport check refused ${object.name} in ${object.package}: ${(error as Error).message}. Nothing was created.`); }
  if (!choice.recording) return '';
  if (!session.config.writeTransportable) throw new Error(recordedRefusal(object.name, object.package));
  const configured = session.config.transportNumber;
  if (configured && choice.candidates.some(c => c.number === configured)) return configured;
  throw new Error(transportRefusal(object, choice, configured));
}

/** mcp__abap__transport's create: a new request for the object a Write path names; the session then uses it. */
export async function newTransport($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<string> {
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (!description || description.length > MAX_DESCRIPTION) throw new Error(`A new request needs a description of 1 to ${MAX_DESCRIPTION} characters.`);
  if (typeof input.path !== 'string') throw new Error('Creating a request needs path: the abap:<PACKAGE>/<name>.<type>.abap the Write will create.');
  const wanted = writeTarget(input.path);
  if (!wanted.package) throw new Error('path must name the package: abap:<PACKAGE>/<name>.<type>.abap.');
  if (isLocalPackage(wanted.package)) throw new Error(`${wanted.package} is a local package; its objects need no transport request.`);
  if (!session.config.writeTransportable) throw new Error(recordedRefusal(wanted.name, wanted.package));
  const number = await createTransport($, session.config, { name: wanted.name, type: wanted.type, package: wanted.package }, description);
  session.config.transportNumber = number;
  return number;
}

export async function lsp($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Answer> {
  const operation = typeof input.operation === 'string' ? input.operation : '';
  if (operation === 'workspaceSymbol') return workspaceSymbol($, session, input);
  if (['prepareCallHierarchy', 'incomingCalls', 'outgoingCalls'].includes(operation)) {
    throw new Error(`${operation} is not available: the ADT language server has no call hierarchy. For callers and other where-used questions use findReferences on the method name (line and character from a Read or Grep).`);
  }
  // Name shorthands resolve like Read; the reported URI is the canonical one.
  const uri = await target($, session, input.filePath);
  if (operation === 'documentSymbol' && isJsonFile(uri)) {
    // adt-dev has outlines for ABAP sources only; an AFF JSON file gets its skeleton, which is still valid JSON.
    const { content } = await cachedSource($, session, uri);
    const found = jsonSkeleton(content, MENTION_BYTES);
    if (!found) throw new Error('documentSymbol on this file: it is not valid JSON, or even its skeleton is over 48 KiB. Read it in windows.');
    const text = [`JSON skeleton of ${uri}: ${found.totalLines.toLocaleString('en-US')} lines.`, ...skeletonLegend(found), '', found.skeleton].join('\n');
    return { result: { operation, filePath: uri, result: text, resultCount: found.cut.length, fileCount: 1 }, context: ['Skeleton from the saved source; it is not source: Read a range before editing there.'] };
  }
  if (operation === 'documentSymbol') {
    const filter = symbolFilter(input.query);
    const found = await outline($, session, uri, filter);
    const context = ['Outline from the saved source. Read a body with offset=start, limit=lines.'];
    if (filter) context.push(`Filtered by ${filterLabel(filter)}; without query the outline lists every symbol.`);
    if (found.failed.length) context.push(missedNote(found.failed));
    return { result: formatFiles(uri, found.files), context };
  }
  const method = LSP_METHODS[operation];
  if (!method && operation !== 'goToImplementation') throw new Error(`Supported LSP operations on abap: paths: documentSymbol, goToImplementation, ${Object.keys(LSP_METHODS).join(', ')}.`);
  const asked = lspPosition(input.line, input.character);
  const { content } = await cachedSource($, session, uri);
  const lines = sourceLines(content).lines;
  if (asked.line >= Math.max(1, lines.length)) throw new Error(`line ${input.line} is beyond the end of the object`);
  // ADT answers only on an identifier: a cursor on a blank, a bracket or past the name moves onto the nearest one.
  const cursor = snapCursor(lines[asked.line] ?? '', asked.character, input.query as string | undefined);
  const position = { line: asked.line, character: cursor.character };
  const ask: Ask = (method, at, text = content) => sidecarRequest($, session.config, session.sidecar, {
    op: 'lsp', uri: at.uri, method, position: { line: at.line, character: at.character }, content: text,
    languageId: at.uri.endsWith('.abap') ? 'abap' : 'jsonc',
  }, { timeoutMs: SIDECAR_TIMEOUT_MS, signal });
  const here = { uri, ...position };
  const context = ['LSP results are not shown source: Read the file at the position before editing there. Files are abap:<file name> shorthands; the Read reports the canonical URI Edit takes.'];
  let formatted;
  if (operation === 'goToImplementation') {
    const found = await implementations($, session, here, memberName(cursor.word), ask);
    formatted = formatLsp(operation, uri, found.hits.map(toLocation), position);
    context.push(found.how);
  } else if (operation === 'findReferences') {
    const hits = locationHits(await ask(method!, here));
    const kinded = await withKinds($, session, hits, memberName(cursor.word));
    formatted = formatLsp(operation, uri, hits.map(toLocation), position, kinded.extras);
    context.push(...kinded.notes);
  } else {
    formatted = formatLsp(operation, uri, await ask(method!, here), position);
  }
  if (cursor.moved) context.unshift(`Position ${asked.line + 1}:${asked.character + 1} moved to ${position.line + 1}:${position.character + 1} (${cursor.word}), the nearest identifier${typeof input.query === 'string' && input.query.trim().toLowerCase() === cursor.word.toLowerCase() ? ' named by query' : ''}.`);
  if (operation === 'goToDefinition' && formatted.resultCount > 1) {
    context.push('For an interface or redefined method, ADT returns the declaration together with the implementations it knows (including test doubles). The .intf.abap entry is the declaration.');
  }
  return { result: formatted, context };
}

/** One LSP request at a position of a file whose text is given (the asked file's by default). */
type Ask = (method: string, at: LocationHit, text?: string) => Promise<unknown>;

const toLocation = (hit: LocationHit) => hit.location ?? ({ uri: hit.uri, range: { start: { line: hit.line, character: hit.character }, end: { line: hit.line, character: hit.character } } });
const hitKey = (uri: string, line: number, character: number) => `${uri}#${line}:${character}`;
// Hit files a where-used reads to name each hit's kind, and how many at a time; past it the hits keep no kind.
const KIND_FILES = 100;
const KIND_FETCHES = 8;
// Kinds shown after a hit's position; calls and other uses go unmarked, the summary counts them.
const MARKED = new Set(['declaration', 'implementation', 'redefinition', 'package interface']);

/** The source lines of the hit files (the first KIND_FILES), and the files that were not read. */
async function hitSources($: EngineInterface, session: Session, hits: LocationHit[]): Promise<{ sources: Map<string, string[]>; unread: string[] }> {
  const files = [...new Set(hits.map(hit => hit.uri))].filter(file => /\.abap$/i.test(file));
  const { files: read, failed } = await fetchSources($, session, files.slice(0, KIND_FILES), KIND_FETCHES);
  return { sources: new Map(read.map(file => [file.uri, sourceLines(file.content).lines])), unread: [...failed, ...files.slice(KIND_FILES)] };
}

/**
 * findReferences hits with their kinds, from the statement at each hit's line: the declaration, implementations and
 * redefinitions marked, NEW x( ) counted once (ADT reports the constructor at NEW and the class name after it).
 */
async function withKinds($: EngineInterface, session: Session, hits: LocationHit[], name: string): Promise<{ extras: LocationExtras; notes: string[] }> {
  if (!hits.length) return { extras: {}, notes: [] };
  const { sources, unread } = await hitSources($, session, hits);
  const kinded = kindedHits(hits, sources, name);
  const kinds = new Map(kinded.hits.filter(hit => hit.kind).map(hit => [hitKey(hit.uri, hit.line, hit.character), hit.kind!]));
  const kept = new Set(kinded.hits.map(hit => hitKey(hit.uri, hit.line, hit.character)));
  const summary = kindSummary(kinded.hits);
  const folded = kinded.folded ? ` ${kinded.folded} NEW x( ) counted once (ADT gives the constructor at NEW and the name after it).` : '';
  const notes = ['Kinds come from the statement at each hit\'s line (saved source): declarations, implementations, redefinitions and package interface entries are marked; calls and other uses are not.'];
  if (unread.length) notes.push(`No kind for the hits in ${unread.length} file${unread.length === 1 ? '' : 's'} not read (past the first ${KIND_FILES}, or adt-dev failed): ${unread.slice(0, 10).map(fileShorthand).join(', ')}${unread.length > 10 ? ', …' : ''}.`);
  return {
    extras: {
      skip: (uri, line, character) => !kept.has(hitKey(uri, line, character)),
      kindOf: (uri, line, character) => { const kind = kinds.get(hitKey(uri, line, character)); return kind && MARKED.has(kind) ? `(${kind})` : undefined; },
      summary: summary || folded ? [`${summary}.${folded}`.replace(/^\. /, '')] : [],
    },
    notes,
  };
}

/**
 * goToImplementation, computed from ADT's answers (the ADT LS has no textDocument/implementation): on a method call
 * goToDefinition returns the declaration plus the implementations ADT knows (as on main). Elsewhere (on the
 * declaration, an implementation) findReferences gives the calls: the first call's definitions are asked. Without a
 * call, the implementations among the references are taken. The statement at each location decides what is an
 * implementation: a METHOD body (a redefinition has one too; its METHODS … REDEFINITION line is not counted again).
 */
async function implementations($: EngineInterface, session: Session, here: LocationHit, name: string, ask: Ask): Promise<{ hits: KindedHit[]; how: string }> {
  const bodies = async (hits: LocationHit[]) => {
    const { sources } = await hitSources($, session, hits);
    return kindedHits(hits, sources, name).hits.filter(hit => hit.kind === 'implementation');
  };
  const atCursor = locationHits(await ask('textDocument/definition', here));
  if (atCursor.length > 1) return { hits: await bodies(atCursor), how: `From ADT's definitions at the call ${fileShorthand(here.uri)}:${here.line + 1}:${here.character + 1}: the implementations among them.` };
  const references = locationHits(await ask('textDocument/references', here));
  const { sources } = await hitSources($, session, references);
  const kinded = kindedHits(references, sources, name).hits;
  const call = firstCall(kinded);
  if (call) {
    const text = sources.get(call.uri)?.join('\n');
    const atCall = text === undefined ? [] : locationHits(await ask('textDocument/definition', call, text));
    if (atCall.length > 1) return { hits: await bodies(atCall), how: `From ADT's definitions at the call ${fileShorthand(call.uri)}:${call.line + 1}:${call.character + 1} (the first call among the references): the implementations among them.` };
  }
  return {
    hits: kinded.filter(hit => hit.kind === 'implementation'),
    how: `From findReferences: the METHOD bodies among ${references.length} references${call ? '' : ' (none of them is a call)'}.`,
  };
}

/** workspaceSymbol: objects by name through ADT's object search; query is a name with * and ?, optionally .<TYPE>. */
async function workspaceSymbol($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  const match = /^([A-Za-z0-9_/$*?]+)(?:\.([A-Za-z0-9]{4}))?$/.exec(query.replace(/^abap:/i, ''));
  if (!match) throw new Error('workspaceSymbol needs query: an object name or part of one, with * and ?, optionally .<TYPE> (e.g. "cl_aff_file_n", "zcl_*_test", "*sales*.intf"). It finds repository objects, not symbols inside them: LSP documentSymbol lists those.');
  const [, name, type] = match as unknown as [string, string, string | undefined];
  const pattern = (/[*?]/.test(name) ? name : `${name}*`).toUpperCase().replace(/\?/g, '*');
  const rows = await listObjects($, session.config, pattern, type ? [type.toUpperCase()] : [], []);
  const formatted = formatWorkspaceSymbols(rows, wildcard(pattern), type);
  const context = [`Repository objects (${session.config.destination}) by name through ADT object search for ${pattern}${type ? ` of type ${type.toUpperCase()}` : ''}. Each is abap:<NAME>.<TYPE>: Read it, Grep it, or LSP documentSymbol for the symbols inside.`];
  if (rows.length >= GLOB_LIMIT) context.push(`ADT returns at most ${GLOB_LIMIT} objects and this search reached that: narrow the query or add .<TYPE>.`);
  return { result: { operation: 'workspaceSymbol', filePath: typeof input.filePath === 'string' ? input.filePath : 'abap:', ...formatted }, context };
}

export async function search($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>): Promise<Answer> {
  return { result: await searchObjects($, session.config, input), context: ['Read the chosen object with abap:<NAME>.<TYPE>; it returns the canonical URI.'] };
}

export async function run($: EngineInterface, session: Session, input: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Answer> {
  const uri = canonicalOnly(input.uri, session.config.destination, 'run');
  if (!new URL(uri).pathname.endsWith('.clas.abap')) throw new Error('run needs the class main file URI (*.clas.abap). Read abap:<CLASS>.CLAS to get it.');
  let output: unknown;
  try { output = await sidecarRequest($, session.config, session.sidecar, { op: 'run', uri }, { signal }); }
  catch (error) {
    throw new Error(`The run failed or was interrupted; its outcome is uncertain: ${(error as Error).message}. Don't retry automatically; side effects may have happened.`);
  }
  let text = typeof output === 'string' ? output : JSON.stringify(output ?? null, null, 2);
  const size = new TextEncoder().encode(text).length;
  const context = ['Output of the ACTIVE version: saved but unactivated edits did not run. Report it; do not rerun automatically.'];
  if (size > RUN_OUTPUT_BYTES) {
    text = new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, RUN_OUTPUT_BYTES)).replace(/�$/, '');
    context.unshift(`Console output truncated to the first 32 KiB of ${size} bytes.`);
  }
  return { result: text, context };
}

export async function status($: EngineInterface, session: Session): Promise<string> {
  let ls: unknown = 'not started (starts on the first LSP request)';
  if (session.sidecar.token) {
    try { ls = await sidecarRequest($, session.config, session.sidecar, { op: 'status' }, { timeoutMs: SIDECAR_TIMEOUT_MS }); } catch (error) { ls = (error as Error).message; }
  }
  return JSON.stringify({ destination: session.config.destination, adtServer: session.config.adtServer, transportNumber: session.config.transportNumber ?? null, languageServer: ls }, null, 2);
}
