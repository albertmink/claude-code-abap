// LSP results in the LSP tool's own shape, with focused Read hints. Ported from abap-lsp protocol.mjs.

import { typeCode, type FoundObject } from './objects.ts';
type Position = { line: number; character: number };
type Span = { start: Position; point: boolean; limit: number };

export type LspResult = { operation: string; filePath: string; result: string; resultCount: number; fileCount: number };

function validPosition(position: unknown): position is Position {
  if (!position || typeof position !== 'object') return false;
  return ['line', 'character'].every(key => {
    const val = (position as Record<string, unknown>)[key];
    return Number.isSafeInteger(val) && (val as number) >= 0 && Number.isSafeInteger((val as number) + 1);
  });
}

function span(range: unknown): Span | null {
  if (!validPosition(range && typeof range === 'object' ? (range as Record<string, unknown>).start : undefined)) return null;
  const rangeObj = range as Record<string, unknown>;
  const { start, end } = rangeObj;
  // A supplied start without an end is only a point, never a source extent.
  if (end === undefined) return { start: start as Position, point: true, limit: 1 };
  if (!validPosition(end)) return null;
  const endPos = end as Position;
  if (endPos.line < (start as Position).line || (endPos.line === (start as Position).line && endPos.character < (start as Position).character)) return null;
  const point = (start as Position).line === endPos.line && (start as Position).character === endPos.character;
  // An end at column zero excludes that line from the Read window.
  const lastLine = endPos.line > (start as Position).line && endPos.character === 0 ? endPos.line : endPos.line + 1;
  const limit = Math.max(1, lastLine - (start as Position).line);
  if (!Number.isSafeInteger(limit) || limit < 1) return null;
  return { start: start as Position, point, limit };
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

const coordinates = (position: Position) => `${position.line + 1}:${position.character + 1}`;
const point = (uri: string, range: Span | null) => range ? `${uri}:${coordinates(range.start)}` : uri;

function readHint(full: Span | null, selection: Span | null, location = false): string {
  const read = full ?? selection;
  if (!read) return 'Read range unavailable.';
  const offset = read.start.line + 1;
  const lines = `${offset}–${offset + (read.limit - 1)}`;
  const scope = read.point ? `point-only, line ${offset}; source extent unavailable`
    : full ? `source lines ${lines}`
    : `${location ? 'location' : 'selection'}-only, lines ${lines}; source extent unavailable`;
  return `Read: offset=${offset}, limit=${read.limit} (${scope})`;
}

// findReferences and goToDefinition: files named by their AFF file name, grouped by package, positions in line order.
const LOCATIONS_LEGEND = 'Files are abap: shorthands for Read, Grep and LSP; positions are line:character, Read with offset=line.';
// Repository folders that start an object's category below its package (Source Code Library/Classes/<OBJECT>/<file>).
const CATEGORY_FOLDERS = new Set(['Source Code Library', 'Texts', 'Dictionary', 'Core Data Services', 'Business Services', 'Others']);

/** A hit's position: line:character, the full line range when ADT gives one over several lines, or a point marker. */
function position(full: Span | null, selection: Span | null): string {
  const cursor = selection ?? full;
  if (!cursor) return 'position unavailable';
  const read = full ?? selection!;
  const offset = read.start.line + 1;
  const extent = read.limit > 1 ? ` (lines ${offset}-${offset + read.limit - 1})` : read.point && !full ? ' (point)' : '';
  return `${coordinates(cursor.start)}${extent}`;
}

type RepoFile = { destination: string; packageLabel: string; file: string };

/** Destination, package path and file name of a canonical abap:/repotree-v1/ or abap:/flat/ URI, or null for anything else. */
function repoFile(uri: string): RepoFile | null {
  // A flat URI (standalone adt-dev) carries no package folders.
  const flat = /^abap:\/flat\/([^/?#]+)\/([^/?#]+\.[^/?#]+)$/.exec(uri);
  if (flat) {
    try { return { destination: decodeURIComponent(flat[1]!), packageLabel: '', file: decodeURIComponent(flat[2]!) }; }
    catch { return null; }
  }
  const match = /^abap:\/repotree-v1\/([^/?#]+)\/((?:[^/?#]+\/)*)([^/?#]+\.[^/?#]+)$/.exec(uri);
  if (!match) return null;
  try {
    const folders = match[2]!.split('/').filter(Boolean).map(decodeURIComponent);
    const category = folders.findIndex(folder => CATEGORY_FOLDERS.has(folder));
    const below = category >= 0 ? folders.slice(0, category) : folders.length >= 4 ? folders.slice(0, -3) : folders;
    const [root, ...packages] = below;
    const packageLabel = root === 'System Library' ? packages.join('/') : root === 'Local Objects ($TMP)' ? ['$TMP', ...packages].join('/') : below.join('/');
    return { destination: decodeURIComponent(match[1]!), packageLabel, file: decodeURIComponent(match[3]!) };
  } catch { return null; }
}

/** How each hit file is named: its abap: file name shorthand, or the full URI when that would be ambiguous. */
function labels(origin: string, targets: string[]): { label: (target: string) => string; packageOf: (target: string) => string } {
  const home = repoFile(origin)?.destination;
  const parsed = new Map(targets.map(target => [target, repoFile(target)]));
  // A shorthand only where it names the file unambiguously: same destination, and no other hit file of that name.
  const names = new Map<string, number>();
  for (const info of parsed.values()) if (info) names.set(info.file.toLowerCase(), (names.get(info.file.toLowerCase()) ?? 0) + 1);
  const label = (target: string) => {
    const info = parsed.get(target);
    return info && info.destination === home && names.get(info.file.toLowerCase()) === 1 ? `abap:${info.file}` : target;
  };
  const packageOf = (target: string) => parsed.get(target)?.packageLabel || '(no package)';
  return { label, packageOf };
}

function locationGroups(origin: string, hits: { target: string; text: string; line: number; character: number }[]): string[] {
  const targets = [...new Set(hits.map(hit => hit.target))];
  const { label, packageOf } = labels(origin, targets);
  // Transportable packages first, then local objects, each A-Z; files A-Z; hits in line order.
  const order = (pkg: string) => [Number(pkg.startsWith('$')), pkg] as const;
  targets.sort((a, b) => {
    const [x, y] = [order(packageOf(a)), order(packageOf(b))];
    return x[0] - y[0] || x[1].localeCompare(y[1]) || label(a).localeCompare(label(b)) || a.localeCompare(b);
  });
  const lines: string[] = [];
  let current: string | undefined;
  for (const target of targets) {
    if (packageOf(target) !== current) lines.push(current = packageOf(target));
    const rows = hits.filter(hit => hit.target === target).sort((a, b) => a.line - b.line || a.character - b.character);
    lines.push(`  ${label(target)}  ${rows.map(hit => hit.text).join(', ')}`);
  }
  return lines;
}

/**
 * Where-used extras for a location list: a kind per hit (shown after its position), hits left out (the NEW of
 * NEW x( )), and summary lines under the header. Hits are keyed by uri and zero-based line and character.
 */
export type LocationExtras = { kindOf?: (uri: string, line: number, character: number) => string | undefined; skip?: (uri: string, line: number, character: number) => boolean; summary?: string[] };
const NOUNS: Record<string, string> = { findReferences: 'reference', goToDefinition: 'definition', goToImplementation: 'implementation' };

/** An LSP result as text; `at` is the zero-based position asked, for hover's native header. */
export function formatLsp(operation: string, uri: string, value: unknown, at?: Position, extras: LocationExtras = {}): LspResult {
  let text: string, count = 0, fileCount = 0;
  const lines: string[] = [];
  if (operation === 'hover') {
    const content = value && typeof value === 'object' ? (value as Record<string, unknown>).contents : undefined;
    const items = Array.isArray(content) ? content : [content];
    text = items.filter(Boolean).map((item): string => typeof item === 'string' ? item : (item && typeof item === 'object' && 'value' in item ? String((item as Record<string, unknown>).value) : '')).join('\n\n');
    count = text ? 1 : 0; fileCount = count;
    text = !text ? NO_HOVER : at ? `Hover info at ${coordinates(at)}:\n\n${text}` : text;
  } else if (operation === 'documentSymbol') {
    const lines: string[] = [];
    const uris = new Set<string>();
    const visit = (symbols: unknown[] | undefined, depth = 0): void => {
      for (const symbol of symbols ?? []) {
        if (!(symbol && typeof symbol === 'object')) continue;
        const sym = symbol as Record<string, unknown>;
        const target = (sym.location && typeof sym.location === 'object' ? (sym.location as Record<string, unknown>).uri : sym.uri) ?? uri;
        const full = sym.location ? null : (sym.range ? span(sym.range) : null);
        const selection = sym.location && typeof sym.location === 'object' ? span((sym.location as Record<string, unknown>).range) : (sym.selectionRange ? span(sym.selectionRange) : null);
        const indent = '  '.repeat(depth);
        lines.push(`${indent}${sym.name ?? ''} — ${point(target as string, selection ?? full)}`);
        if (sym.containerName) lines.push(`${indent}  Container: ${sym.containerName}`);
        lines.push(`${indent}  ${readHint(full, selection, Boolean(sym.location))}`);
        uris.add(target as string);
        count++; visit(Array.isArray(sym.children) ? sym.children : undefined, depth + 1);
      }
    };
    visit(Array.isArray(value) ? value : undefined);
    if (lines.length) lines.unshift(`${plural(count, 'symbol')}.`);
    text = lines.join('\n') || NO_SYMBOLS;
    fileCount = uris.size;
  } else {
    const locations: unknown[] = value ? (Array.isArray(value) ? value : [value]) : [];
    const files = new Set<string>();
    const hits: { target: string; text: string; line: number; character: number }[] = [];
    for (const location of locations) {
      if (!(location && typeof location === 'object')) continue;
      const loc = location as Record<string, unknown>;
      const target = loc.targetUri ?? loc.uri;
      if (!target) throw new Error('ADT returned a location without a URI');
      const link = loc.targetUri != null;
      const full = link ? (loc.targetRange ? span(loc.targetRange) : null) : null;
      const selection = link ? (loc.targetSelectionRange ? span(loc.targetSelectionRange) : null) : (loc.range ? span(loc.range) : null);
      const cursor = (selection ?? full)?.start;
      if (cursor && extras.skip?.(target as string, cursor.line, cursor.character)) continue;
      const kind = cursor ? extras.kindOf?.(target as string, cursor.line, cursor.character) : undefined;
      hits.push({ target: target as string, text: `${position(full, selection)}${kind ? ` ${kind}` : ''}`, line: cursor ? cursor.line : Infinity, character: cursor ? cursor.character : Infinity });
      files.add(target as string);
    }
    if (hits.length === 1 && operation === 'goToDefinition' && Number.isFinite(hits[0]!.line)) {
      // One definition reads as native's: Defined in <file>:<line>:<character>, its package on the next line.
      const [hit] = hits as [typeof hits[0]];
      const { label, packageOf } = labels(uri, [hit.target]);
      const extent = /\(lines (\d+-\d+)\)/.exec(hit.text)?.[1];
      lines.push(`Defined in ${label(hit.target)}:${hit.line + 1}:${hit.character + 1}`, `Package: ${packageOf(hit.target)}${extent ? `; the definition spans lines ${extent}` : ''}`);
    } else if (hits.length) {
      const noun = NOUNS[operation] ?? 'definition';
      lines.push(`${plural(hits.length, noun)} in ${plural(files.size, 'file')}, by package.`, ...(extras.summary ?? []), LOCATIONS_LEGEND, ...locationGroups(uri, hits));
    }
    text = lines.join('\n') || (operation === 'findReferences' ? NO_REFERENCES : operation === 'goToImplementation' ? NO_IMPLEMENTATION : NO_DEFINITION);
    count = hits.length; fileCount = files.size;
  }
  return { operation, filePath: uri, result: text, resultCount: count, fileCount };
}

export type AdtSymbol = { name: string; kind: string; visibility?: string; startLine?: number; endLine?: number; section?: string; isFinal?: boolean; isAbstract?: boolean };

// Symbols that own the declarations and bodies within their line ranges.
const CONTAINER_KINDS = new Set(['class', 'testclass', 'interface']);

// Outline group order: containers, then code bodies, then declarations; kinds adt-dev doesn't name follow A-Z.
const KIND_ORDER = ['class', 'testclass', 'interface', 'constructor', 'method', 'testmethod', 'event', 'function', 'form', 'module', 'eventblock', 'macro', 'type', 'constant', 'attribute'];
const KIND_LABEL: Record<string, string> = {
  class: 'Classes', testclass: 'Test classes', interface: 'Interfaces', constructor: 'Constructors', method: 'Methods', testmethod: 'Test methods',
  event: 'Events', function: 'Functions', form: 'Forms', module: 'Modules', eventblock: 'Event blocks', macro: 'Macros', type: 'Types', constant: 'Constants', attribute: 'Attributes',
};
const VISIBILITY_ORDER = ['public', 'protected', 'private'];
// One-line declarations, many per class: listed by name under their group's line span instead of a line each.
const NAME_LISTED = new Set(['type', 'constant', 'attribute']);
// Bodies worth ranking by size, so the outline says which ones are too long to Read whole.
const BODIES = new Set(['constructor', 'method', 'testmethod', 'function', 'form', 'module', 'eventblock', 'macro']);
const LARGEST = 5;
const READ_RULE = 'Ranges are start-end (lines); Read a body with offset=start, limit=lines.';

type Ranged = AdtSymbol & { startLine: number; endLine: number };
type Group = { kind: string; visibility: string; ranged: boolean; symbols: AdtSymbol[] };
// A class (or interface) of the file: its definition and implementation symbols, and what lies within them.
type Owner = { name: string; kind: string; visibility?: string; parts: Ranged[]; symbols: AdtSymbol[] };

const rank = (order: string[], value: string) => { const index = order.indexOf(value); return index < 0 ? order.length : index; };
const ranged = (symbol: AdtSymbol): symbol is Ranged =>
  Number.isSafeInteger(symbol.startLine) && Number.isSafeInteger(symbol.endLine) && symbol.startLine! >= 1 && symbol.endLine! >= symbol.startLine!;
const size = (symbol: { startLine: number; endLine: number }) => symbol.endLine - symbol.startLine + 1;
const byName = (a: AdtSymbol, b: AdtSymbol) => a.name.localeCompare(b.name) || (a.startLine ?? 0) - (b.startLine ?? 0);
const named = (symbols: AdtSymbol[]) => symbols.filter(symbol => typeof symbol?.name === 'string' && symbol.name !== '' && typeof symbol.kind === 'string');

/** Groups by kind, visibility and whether ADT gave a range, in the outline's fixed order. */
function kindGroups(symbols: AdtSymbol[]): Group[] {
  const groups = new Map<string, Group>();
  for (const symbol of symbols) {
    const kind = symbol.kind.toLowerCase(), visibility = (symbol.visibility ?? '').toLowerCase(), hasRange = ranged(symbol);
    const key = `${kind}|${visibility}|${hasRange}`;
    if (!groups.has(key)) groups.set(key, { kind, visibility, ranged: hasRange, symbols: [] });
    groups.get(key)!.symbols.push(symbol);
  }
  return [...groups.values()].sort((a, b) => Number(!a.ranged) - Number(!b.ranged)
    || rank(KIND_ORDER, a.kind) - rank(KIND_ORDER, b.kind) || a.kind.localeCompare(b.kind)
    || rank(VISIBILITY_ORDER, a.visibility) - rank(VISIBILITY_ORDER, b.visibility) || a.visibility.localeCompare(b.visibility));
}

/** One group: bodies a line each, one-line declarations as a name list under their span, unranged symbols by name. */
function renderGroup(group: Group, indent: string): string[] {
  const members = [...group.symbols].sort(byName);
  const label = [KIND_LABEL[group.kind] ?? `${group.kind} symbols`, group.visibility].filter(Boolean).join(', ');
  if (!group.ranged) return ['', `${indent}${label} (${members.length}), no line range from ADT; Grep for the name:`, `${indent}  ${members.map(symbol => symbol.name).join(', ')}`];
  if (NAME_LISTED.has(group.kind)) {
    const from = Math.min(...members.map(symbol => symbol.startLine!)), to = Math.max(...members.map(symbol => symbol.endLine!));
    return ['', `${indent}${label} (${members.length}), lines ${from}-${to}:`, `${indent}  ${members.map(symbol => symbol.name).join(', ')}`];
  }
  return ['', `${indent}${label} (${members.length})`, ...members.map(symbol =>
    `${indent}  ${[symbol.name, symbol.section].filter(Boolean).join(' ')} ${symbol.startLine}-${symbol.endLine} (${size(symbol as Ranged)})`)];
}

/**
 * The file's classes, each with the symbols its ranges contain (the innermost range wins), and the symbols no class
 * contains. adt-dev's list is flat with no parent, so the line ranges are the only link between a method and its class.
 */
function owners(symbols: AdtSymbol[]): { owners: Owner[]; loose: AdtSymbol[] } {
  const parts = symbols.filter((symbol): symbol is Ranged => CONTAINER_KINDS.has(symbol.kind.toLowerCase()) && ranged(symbol));
  const byOwner = new Map<string, Owner>();
  for (const part of [...parts].sort((a, b) => a.startLine - b.startLine)) {
    const key = part.name.toUpperCase();
    if (!byOwner.has(key)) byOwner.set(key, { name: part.name, kind: part.kind.toLowerCase(), visibility: part.visibility, parts: [], symbols: [] });
    byOwner.get(key)!.parts.push(part);
  }
  const loose: AdtSymbol[] = [];
  for (const symbol of symbols) {
    if (CONTAINER_KINDS.has(symbol.kind.toLowerCase())) { if (!ranged(symbol)) loose.push(symbol); continue; }
    const line = ranged(symbol) ? symbol.startLine : undefined;
    const around = line === undefined ? [] : parts.filter(part => part.startLine <= line && line <= part.endLine);
    const innermost = around.sort((a, b) => size(a) - size(b))[0];
    if (innermost) byOwner.get(innermost.name.toUpperCase())!.symbols.push(symbol); else loose.push(symbol);
  }
  return { owners: [...byOwner.values()], loose };
}

const ownerHeading = (owner: Owner) => {
  const kind = owner.kind === 'testclass' ? 'test class' : owner.kind;
  const parts = [...owner.parts].sort((a, b) => a.startLine - b.startLine)
    .map(part => `${part.section ? `${part.section} ` : ''}${part.startLine}-${part.endLine} (${size(part)})`);
  return `${owner.name} (${[kind, owner.visibility].filter(Boolean).join(', ')}): ${parts.join(', ')}`;
};

/**
 * One file's outline without its title line: the grouping rule, the largest bodies, then the groups. A file with
 * several classes (local classes, test classes, programs) is grouped by class first, in source order, so two methods
 * of the same name stay apart; `Largest` then names them CLASS=>METHOD.
 */
function outlineBody(symbols: AdtSymbol[]): string[] {
  const found = owners(symbols);
  const byClass = found.owners.length > 1;
  const lines = [`${READ_RULE} Groups by ${byClass ? 'class, then ' : ''}kind and visibility, names A-Z.`];
  const ownerOf = new Map<AdtSymbol, Owner>(found.owners.flatMap(owner => owner.symbols.map(symbol => [symbol, owner] as const)));
  const label = (symbol: AdtSymbol) => byClass && ownerOf.has(symbol) ? `${ownerOf.get(symbol)!.name}=>${symbol.name}` : symbol.name;
  const bodies = symbols.filter((symbol): symbol is Ranged => BODIES.has(symbol.kind.toLowerCase()) && ranged(symbol));
  if (bodies.length > LARGEST) {
    const largest = [...bodies].sort((a, b) => size(b) - size(a) || label(a).localeCompare(label(b)) || a.startLine - b.startLine).slice(0, LARGEST);
    lines.push(`Largest: ${largest.map(symbol => `${label(symbol)} ${size(symbol)}`).join(', ')}`);
  }
  if (!byClass) {
    for (const group of kindGroups(symbols)) lines.push(...renderGroup(group, ''));
    return lines;
  }
  for (const owner of found.owners) {
    lines.push('', ownerHeading(owner));
    for (const group of kindGroups(owner.symbols)) lines.push(...renderGroup(group, '  '));
  }
  if (found.loose.length) {
    lines.push('', '(file level)');
    for (const group of kindGroups(found.loose)) lines.push(...renderGroup(group, '  '));
  }
  return lines;
}

// Native's empty-result sentences, with ADT in place of the language server.
const NO_SYMBOLS = 'No symbols found in document. This may occur if the file is empty, or if ADT has no outline for it.';
const NO_HOVER = 'No hover information available. This may occur if the cursor is not on a symbol, or if ADT cannot resolve it (a syntax error before it, or a name only known at runtime).';
const NO_DEFINITION = 'No definition found. This may occur if the cursor is not on a symbol, or if ADT cannot resolve it (a syntax error before it, or a name only known at runtime).';
const NO_IMPLEMENTATION = 'No implementation found. This may occur if the cursor is not on a method, or if ADT knows no implementation of it.';
const NO_REFERENCES = 'No references found. This may occur if the symbol has no usages, or if ADT\'s where-used index does not cover them.';

/**
 * adt-dev's flat symbol list for one file (one-based inclusive lines) as a compact outline: the URI and the Read rule
 * once, then the groups. Bodies get a line each (start-end and line count), one-line declarations a name list, and
 * symbols without a line range (ADT gives none for macros) are still listed.
 */
export function formatSymbols(uri: string, symbols: AdtSymbol[]): LspResult {
  const valid = named(symbols);
  if (!valid.length) return { operation: 'documentSymbol', filePath: uri, result: NO_SYMBOLS, resultCount: 0, fileCount: 0 };
  return { operation: 'documentSymbol', filePath: uri, result: [`${plural(valid.length, 'symbol')} in ${uri}.`, ...outlineBody(valid)].join('\n'), resultCount: valid.length, fileCount: 1 };
}

/** A file's AFF name as the shorthand Read, Grep and LSP take (abap:zcl_foo.clas.testclasses.abap). */
export function fileShorthand(uri: string): string {
  const file = /([^/?#]+)$/.exec(uri)?.[1] ?? uri;
  try { return `abap:${decodeURIComponent(file)}`; } catch { return `abap:${file}`; }
}

/**
 * A class's files (main file and includes) as one outline: a section per file with symbols, headed by its shorthand,
 * because Read offsets are per file. With symbols in only one file it is that file's outline.
 */
export function formatFiles(uri: string, files: { uri: string; symbols: AdtSymbol[] }[]): LspResult {
  const withSymbols = files.map(file => ({ uri: file.uri, symbols: named(file.symbols) })).filter(file => file.symbols.length);
  if (!withSymbols.length) return { operation: 'documentSymbol', filePath: uri, result: NO_SYMBOLS, resultCount: 0, fileCount: 0 };
  if (withSymbols.length === 1) return { ...formatSymbols(withSymbols[0]!.uri, withSymbols[0]!.symbols), filePath: uri };
  const total = withSymbols.reduce((sum, file) => sum + file.symbols.length, 0);
  const lines = [`${plural(total, 'symbol')} in ${withSymbols.length} files of ${fileShorthand(uri)}; each section's ranges are lines of that file: Read it by its shorthand.`];
  for (const file of withSymbols) lines.push('', `${fileShorthand(file.uri)}: ${plural(file.symbols.length, 'symbol')}`, ...outlineBody(file.symbols));
  return { operation: 'documentSymbol', filePath: uri, result: lines.join('\n'), resultCount: total, fileCount: withSymbols.length };
}

// The kinds adt-dev's document symbols take as a filter (its schema's enum): the kinds of class and interface outlines.
export const ADT_DEV_KINDS = ['class', 'testclass', 'interface', 'method', 'testmethod', 'constructor', 'attribute', 'constant', 'type', 'event', 'macro'] as const;
// Every kind a query may name: programs, function modules and function group includes (outlined by the ADT LS) add these.
export const SYMBOL_KINDS = [...ADT_DEV_KINDS, 'function', 'form', 'module', 'eventblock'] as const;

/** A filter's kinds that adt-dev doesn't take; a class or interface outline has none of them. */
export const nonAdtDevKinds = (filter?: SymbolFilter) => (filter?.kinds ?? []).filter(kind => !(ADT_DEV_KINDS as readonly string[]).includes(kind));
export type SymbolFilter = { kinds?: string[]; namePattern?: string };

/**
 * documentSymbol's `query` (the built-in LSP input, meant for workspaceSymbol): leading kind:<k>[,<k>] terms become
 * adt-dev's kinds, the rest a case-insensitive name regex. "kind:testmethod", "^get_", "kind:method,constructor ^set_".
 */
export function symbolFilter(query: unknown): SymbolFilter | undefined {
  if (query === undefined || query === null) return undefined;
  if (typeof query !== 'string') throw new Error('query must be a string: kind:<kind>[,<kind>] and/or a name regex');
  const kinds: string[] = [];
  let rest = query.trim();
  for (let match; (match = /^kind:(\S*)\s*/i.exec(rest)); rest = rest.slice(match[0].length)) {
    for (const kind of match[1]!.split(',').filter(Boolean).map(kind => kind.toLowerCase())) {
      if (!(SYMBOL_KINDS as readonly string[]).includes(kind)) throw new Error(`Unknown symbol kind "${kind}" in query; kinds: ${SYMBOL_KINDS.join(', ')}.`);
      if (!kinds.includes(kind)) kinds.push(kind);
    }
  }
  if (rest) {
    try { new RegExp(rest, 'i'); } catch (error) { throw new Error(`query's name pattern is not a valid regular expression: ${(error as Error).message}`); }
  }
  if (!kinds.length && !rest) return undefined;
  return { ...(kinds.length ? { kinds } : {}), ...(rest ? { namePattern: rest } : {}) };
}

/** How the context names a filter: kinds testmethod and names matching /^get_/. */
export function filterLabel(filter: SymbolFilter): string {
  return [filter.kinds && `kinds ${filter.kinds.join(', ')}`, filter.namePattern && `names matching /${filter.namePattern}/i`].filter(Boolean).join(' and ');
}

/**
 * workspaceSymbol in native's form ("Found N symbols in workspace:", then a section per file), one object per section:
 * abap:<NAME>.<TYPE>: with "NAME (<type label>) - <description>". API release rows and other names are dropped.
 */
export function formatWorkspaceSymbols(rows: FoundObject[], name: RegExp, type?: string): { result: string; resultCount: number; fileCount: number } {
  const seen = new Set<string>();
  const sections: string[] = [];
  for (const row of rows) {
    const code = typeCode(row.type);
    const file = `abap:${row.name.toUpperCase()}.${code}`;
    if (code === 'APIS' || !name.test(row.name) || (type && code !== type.toUpperCase()) || seen.has(file)) continue;
    seen.add(file);
    const label = row.typeName ?? code;
    sections.push(`${file}:\n  ${row.name.toUpperCase()} (${label})${row.description ? ` - ${row.description}` : ''}`);
  }
  if (!sections.length) return { result: 'No symbols found in workspace. This may occur if no object name matches; try a shorter part of the name or * wildcards.', resultCount: 0, fileCount: 0 };
  return { result: `Found ${sections.length} symbol${sections.length === 1 ? '' : 's'} in workspace:\n\n${sections.join('\n\n')}`, resultCount: sections.length, fileCount: sections.length };
}
