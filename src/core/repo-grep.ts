// Repository-wide Grep (path abap: or abap:*) over ADT's source search, which ADT 1.2.1 offers in its language server
// (adtLs/repository/sourceSearch, through the sidecar), not as an MCP tool. ADT searches text, not regular
// expressions, and answers locations without the line text: each | alternative is searched by the longest literal
// every match of it must contain, then the hit files' sources are grepped with the real pattern.
import { wildcard } from './glob.ts';
import { DEFAULT_HEAD_LIMIT, GREP_CHARS, grepOptions, grepItems, shownBlocks, type GrepOptions, type GrepItem } from './grep.ts';

const MODES = ['files_with_matches', 'content', 'count'] as const;

// ABAP keywords that are too generic for search terms
const ABAP_KEYWORDS = new Set([
  'class', 'method', 'data', 'type', 'ref', 'to', 'value', 'endmethod', 'endif', 'endwhile',
  'loop', 'select', 'from', 'where', 'interface', 'endclass', 'public', 'private', 'protected',
  'if', 'elseif', 'else', 'while', 'do', 'enddo', 'at', 'endat', 'catch', 'finally', 'endtry',
  'case', 'when', 'endcase', 'try', 'call', 'perform', 'function', 'form', 'endform',
  'tables', 'parameters', 'read', 'write', 'export', 'import', 'clear', 'move',
  'append', 'insert', 'delete', 'modify', 'sort', 'sum', 'collect', 'compute', 'assign',
  'authority', 'check', 'exit', 'continue', 'raise', 'throw', 'commit', 'rollback', 'refresh',
  'submit', 'with', 'chain', 'endchain', 'dialog', 'screen', 'initialization',
]);

export type RepositoryGrepOptions = {
  mode: typeof MODES[number]; terms: string[]; scope: GrepScope; filter: string; regex: RegExp; ignoreCase: boolean;
  lineNumbers: boolean; onlyMatching: boolean; headLimit?: number; offset: number;
  // The options of the single-object Grep run on each fetched hit file.
  sourceGrep: GrepOptions;
  // Every | alternative is a plain identifier that is its own search term: ADT's locations answer files_with_matches
  // and count without fetching sources (when case-insensitive).
  literal: boolean;
};
/** One location of ADT's source search: a file and a 1-based line. */
export type Hit = { uri: string; line: number };

/** True for a Grep path that asks for the whole repository: abap: or abap:* (Claude may prefix the working directory). */
export function isRepositoryPath(value: unknown): boolean {
  return typeof value === 'string' && /(?:^|\/)abap:\*?$/.test(value.trim());
}

function count(input: Record<string, unknown>, key: string): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${key} must be a whole number of 0 or more`);
  return value as number;
}

function flag(input: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
  return value;
}

/** Splits a pattern at top-level | (outside escapes, classes and groups). */
function alternatives(pattern: string): string[] {
  const parts: string[] = [];
  let depth = 0, inClass = false, current = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!;
    if (char === '\\') { current += char + (pattern[index + 1] ?? ''); index++; continue; }
    if (inClass) { if (char === ']') inClass = false; }
    else if (char === '[') inClass = true;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === '|' && depth === 0) { parts.push(current); current = ''; continue; }
    current += char;
  }
  parts.push(current);
  return parts;
}

/**
 * The longest run of literal text that every match of one alternative must contain, or undefined.
 * Groups, classes, escapes like \s and optional quantifiers end a run; an atom under ? * or {0,…} is dropped.
 * From the literal runs, extract tokens (split on non-identifier characters), then pick the most selective:
 * the longest token that isn't an ABAP keyword. Slash is kept in tokens since ABAP uses /NS/NAME syntax.
 */
export function requiredLiteral(alternative: string): string | undefined {
  const runs: string[] = [];
  let run = '';
  const end = () => { if (run) runs.push(run); run = ''; };
  for (let index = 0; index < alternative.length;) {
    const char = alternative[index]!;
    let literal: string | undefined, next = index + 1;
    if (char === '\\') {
      const escaped = alternative[index + 1];
      if (escaped === undefined) return undefined;
      next = index + 2;
      if (!/[A-Za-z0-9]/.test(escaped)) literal = escaped;
    } else if (char === '[') {
      next = alternative.indexOf(']', index + 2) + 1;
      if (next === 0) return undefined;
    } else if (char === '(') {
      // Anything inside a group may be optional or alternated: skip the whole group.
      let depth = 0;
      for (next = index; next < alternative.length; next++) {
        if (alternative[next] === '\\') { next++; continue; }
        if (alternative[next] === '(') depth++;
        if (alternative[next] === ')' && --depth === 0) break;
      }
      next++;
    } else if (!'.^$*+?{}|)'.includes(char)) {
      literal = char;
    }
    // A quantifier after the atom: ? * {0,…} make it optional, + and {n,…} end the run after it.
    const quantifier = /^(?:[?*+]|\{(\d+)(?:,\d*)?\})\??/.exec(alternative.slice(next));
    if (quantifier) {
      const optional = quantifier[0][0] === '?' || quantifier[0][0] === '*' || quantifier[1] === '0';
      if (literal !== undefined && !optional) run += literal;
      end();
      next += quantifier[0].length;
    } else if (literal !== undefined) {
      run += literal;
    } else {
      end();
    }
    index = next;
  }
  end();

  // Split runs on non-identifier characters (keep slash for /NS/NAME), then pick the best token
  const tokens: string[] = [];
  for (const r of runs) {
    // Split on anything that's not alphanumeric, underscore, or slash
    const parts = r.split(/[^A-Za-z0-9_/]+/).filter(Boolean);
    tokens.push(...parts);
  }

  if (!tokens.length) return undefined;

  // Prefer non-keyword tokens of length >= 3; else longest token overall
  const nonKeywords = tokens.filter(t => !ABAP_KEYWORDS.has(t.toLowerCase()));
  const selectiveNonKeywords = nonKeywords.filter(t => t.length >= 3);
  if (selectiveNonKeywords.length) {
    return selectiveNonKeywords.sort((a, b) => b.length - a.length || a.localeCompare(b))[0];
  }
  // A one- or two-character name (class x) matches nearly everything: the longest token, keyword or not, is more selective.
  return tokens.sort((a, b) => b.length - a.length || a.localeCompare(b))[0];
}

// Class include files; a glob part *.<include>.abap keeps only hits in that include.
export const CLASS_INCLUDE_NAMES = ['definitions', 'implementations', 'localtypes', 'macros', 'testclasses'];
const SHAPES = 'glob parts are package names (SEOK, $TMP), *.<type>[.abap] (*.clas.abap, *.intf), *.<include>.abap (*.testclasses.abap, *.implementations.abap, …) or object name patterns <NAME>[.<TYPE>] with * and ? (cl_aff_l*, zcl_foo*.clas), comma- or space-separated';

/** A name pattern from glob, resolved through ADT's object search into exact names for the object: filter. */
export type NamePattern = { pattern: string; type?: string; name: RegExp };
/**
 * What Grep's glob and type ask for, by the shape of each glob part: packages and object types become ADT filter terms,
 * name patterns are resolved to objects first, include names filter the hit URIs.
 */
export type GrepScope = { packages: string[]; types: string[]; includes: string[]; objects: NamePattern[] };

function globPart(raw: string, scope: GrepScope): void {
  const part = raw.replace(/^(?:\*\*\/)+/, '');
  if (!part) return;
  // A package name never has a wildcard or a dot: that keeps $TMP-style names packages.
  if (!/[*?.]/.test(part)) {
    if (!/^[A-Za-z0-9_/$]+$/.test(part)) throw new Error(`"${raw}" in glob is not a package name; ${SHAPES}.`);
    scope.packages.push(part.toUpperCase());
    return;
  }
  const pieces = part.toLowerCase().split('.');
  if (pieces.length > 1 && pieces.at(-1) === 'abap') pieces.pop();
  const [name, ...rest] = pieces as [string, ...string[]];
  let type: string | undefined, include: string | undefined;
  if (rest.length === 2) [type, include] = rest as [string, string];
  else if (rest.length === 1) { if (CLASS_INCLUDE_NAMES.includes(rest[0]!)) include = rest[0]; else type = rest[0]; }
  const valid = rest.length <= 2 && /^[a-z0-9_/$*?]*$/.test(name) && (type === undefined || type === '*' || /^[a-z0-9]{4}$/.test(type))
    && (include === undefined || CLASS_INCLUDE_NAMES.includes(include)) && !(include && type && type !== '*' && type !== 'clas');
  if (!valid) throw new Error(`"${raw}" in glob has no shape Grep knows; ${SHAPES}.`);
  if (type === '*') type = undefined;
  if (include) { scope.includes.push(include); type = 'clas'; }
  if (!name || /^\*+$/.test(name)) { if (type) scope.types.push(type); return; }
  scope.objects.push({ pattern: name.toUpperCase().replace(/\?/g, '*'), ...(type ? { type } : {}), name: wildcard(name) });
}

/** Grep's glob and type for a repository-wide search. Grep's type keeps its meaning: an object type ("abap" means any). */
export function grepScope(input: Record<string, unknown>): GrepScope {
  const scope: GrepScope = { packages: [], types: [], includes: [], objects: [] };
  if (input.glob !== undefined && input.glob !== null) {
    if (typeof input.glob !== 'string') throw new Error('glob must be a string');
    for (const part of input.glob.replace(/^\{|\}$/g, '').split(/[\s,]+/).filter(Boolean)) globPart(part, scope);
  }
  if (input.type !== undefined && input.type !== null) {
    if (typeof input.type !== 'string') throw new Error('type must be a string');
    scope.types.push(...input.type.split(/[\s,]+/).filter(type => type && type.toLowerCase() !== 'abap').map(type => type.toLowerCase()));
  }
  scope.types = [...new Set(scope.types)];
  scope.includes = [...new Set(scope.includes)];
  // A single type next to name patterns (cl_aff_l*, *.testclasses.abap) applies to them; the search then filters by name only.
  if (scope.objects.length && scope.types.length) {
    const [type] = scope.types;
    if (scope.types.length > 1 || scope.objects.some(object => object.type && object.type !== type)) {
      throw new Error('Name patterns in glob take one object type: give it in the pattern (cl_aff_*.clas) or as the only type.');
    }
    for (const object of scope.objects) object.type = type;
  }
  return scope;
}

/** ADT's search filter (searchProperties) for the packages and types of a scope, plus exact object names when the scope had name patterns. */
export function searchProperties(scope: GrepScope, objects?: string[]): string {
  const terms: string[] = [];
  if (scope.packages.length) terms.push(`#package:${scope.packages.join(',')}`);
  if (scope.types.length && !scope.objects.length) terms.push(`#type:${scope.types.join(',')}`);
  if (objects?.length) terms.push(`#object:${objects.join(',')}`);
  return terms.join(' ');
}

/** Whether a hit URI is in the scope's include files (all files when the scope names none). */
export function inIncludes(scope: GrepScope, uri: string): boolean {
  if (!scope.includes.length) return true;
  const include = /\.clas\.([a-z_]+)\.abap$/i.exec(uri)?.[1]?.toLowerCase();
  return include !== undefined && scope.includes.includes(include);
}

export function repositoryGrepOptions(input: Record<string, unknown>): RepositoryGrepOptions {
  if (typeof input.pattern !== 'string' || input.pattern === '') throw new Error('Grep requires a non-empty pattern');
  const multiline = flag(input, 'multiline', false);
  const contextLines = ['-A', '-B', '-C', 'context'].some(key => (count(input, key) ?? 0) > 0);
  const inline = /^\(\?i\)/.exec(input.pattern);
  const pattern = inline ? input.pattern.slice(inline[0].length) : input.pattern;
  const ignoreCase = inline ? true : flag(input, '-i', true);
  let regex: RegExp;
  try { regex = new RegExp(pattern, `gu${ignoreCase ? 'i' : ''}`); }
  catch (error) { throw new Error(`Invalid Grep pattern (JavaScript regular expression, u flag): ${(error as Error).message}`); }
  const terms: string[] = [];
  let literal = ignoreCase && !multiline;
  for (const alternative of alternatives(pattern)) {
    const term = requiredLiteral(alternative);
    if (!term || term.length < 2) {
      throw new Error(`Repository-wide Grep uses ADT source search, which needs literal text: the alternative "${alternative}" has no literal part of 2 or more characters that every match contains. Put a literal word in each | alternative.`);
    }
    if (alternative !== term) literal = false;
    if (!terms.some(known => known.toLowerCase() === term.toLowerCase())) terms.push(term);
  }
  const mode = (input.output_mode ?? 'files_with_matches') as RepositoryGrepOptions['mode'];
  if (!MODES.includes(mode)) throw new Error(`output_mode must be one of ${MODES.join(', ')}`);
  const scope = grepScope(input);
  // Context lines count only in content mode, as in ripgrep's other modes.
  const sourceGrep = grepOptions({ ...input, glob: undefined, type: undefined, output_mode: mode, head_limit: 0, offset: 0,
    ...(contextLines && mode !== 'content' ? { '-A': undefined, '-B': undefined, '-C': undefined, context: undefined } : {}) });
  return {
    mode, terms, scope, filter: searchProperties(scope), regex, ignoreCase,
    lineNumbers: flag(input, '-n', true), onlyMatching: flag(input, '-o', false),
    headLimit: count(input, 'head_limit'), offset: count(input, 'offset') ?? 0,
    sourceGrep, literal,
  };
}

/**
 * adtLs/repository/sourceSearch's answer, { locations: [{ uri, range }], messages?, hasMore }, as hits with 1-based
 * lines. `uri` maps each location URI to the session's canonical form.
 */
export function parseSourceSearch(value: unknown, uri: (raw: string) => string = raw => raw): { hits: Hit[]; hasMore: boolean } {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  if (!Array.isArray(record.locations)) throw new Error(`ADT source search returned no locations; got ${JSON.stringify(value).slice(0, 300)}`);
  const hits: Hit[] = [];
  for (const location of record.locations as unknown[]) {
    const { uri: raw, range } = (location ?? {}) as { uri?: unknown; range?: { start?: { line?: unknown } } };
    const line = range?.start?.line;
    if (typeof raw === 'string' && Number.isSafeInteger(line) && (line as number) >= 0) hits.push({ uri: uri(raw), line: (line as number) + 1 });
  }
  return { hits, hasMore: record.hasMore === true };
}

/** The object a hit file belongs to, from its AFF file name: cl_foo for cl_foo.clas.testclasses.abap, seok for seok.fugr.x.func.abap. */
export function hitObject(uri: string): string {
  const file = uri.split('/').pop() ?? uri;
  let name = file;
  try { name = decodeURIComponent(file); } catch { /* keep it encoded */ }
  return name.split('.')[0]!.toLowerCase();
}

/** The hit files in search order, deduplicated, kept to the scope's includes, with their distinct lines. */
export function hitFiles(hits: Hit[], scope: GrepScope): Map<string, number[]> {
  const byFile = new Map<string, Set<number>>();
  for (const hit of hits) {
    if (!inIncludes(scope, hit.uri)) continue;
    if (!byFile.has(hit.uri)) byFile.set(hit.uri, new Set());
    byFile.get(hit.uri)!.add(hit.line);
  }
  return new Map([...byFile].map(([uri, lines]) => [uri, [...lines].sort((a, b) => a - b)]));
}

export type RepositoryGrepOutcome = { result: Record<string, unknown>; files: number; matchingLines: number; shown: number; total: number; cut: boolean };

/** head_limit and offset as native Grep applies them, then a whole-line cut to the inline character budget. */
function page<T>(items: T[], text: (item: T) => string, options: Pick<RepositoryGrepOptions, 'headLimit' | 'offset'>) {
  const limit = options.headLimit ?? DEFAULT_HEAD_LIMIT;
  const sliced = options.headLimit === 0 ? items.slice(options.offset) : items.slice(options.offset, options.offset + limit);
  const appliedLimit = options.headLimit !== 0 && items.length - options.offset > limit ? limit : undefined;
  let shown = sliced, chars = 0, cut = false;
  for (let index = 0; index < sliced.length; index++) {
    chars += text(sliced[index]!).length + (index ? 1 : 0);
    if (chars > GREP_CHARS) { shown = sliced.slice(0, index); cut = true; break; }
  }
  const paging = {
    ...(appliedLimit !== undefined || cut ? { appliedLimit: appliedLimit ?? shown.length } : {}),
    ...(options.offset > 0 ? { appliedOffset: options.offset } : {}),
  };
  return { shown, cut, paging };
}

/**
 * files_with_matches or count straight from ADT's locations, for a pattern of plain identifiers searched as they are:
 * no source is fetched. Each distinct hit line counts once, as ripgrep counts lines.
 */
export function locationResult(files: Map<string, number[]>, options: RepositoryGrepOptions): RepositoryGrepOutcome {
  const matchingLines = [...files.values()].reduce((sum, lines) => sum + lines.length, 0);
  const items = options.mode === 'count' ? [...files].map(([uri, lines]) => `${uri}:${lines.length}`) : [...files.keys()];
  const { shown, cut, paging } = page(items, item => item, options);
  const base = { files: files.size, matchingLines, shown: shown.length, total: items.length, cut };
  if (options.mode === 'count') return { ...base, result: { mode: 'count', numFiles: files.size, filenames: [], content: shown.join('\n'), numMatches: matchingLines, ...paging } };
  return { ...base, result: { mode: 'files_with_matches', filenames: shown, numFiles: shown.length, totalFiles: files.size, ...paging } };
}

type Row = { text: string; uri?: string; item?: GrepItem };

/**
 * The single-object Grep over each fetched full source, in ripgrep's multi-file form (uri:line:text for matches,
 * uri-line-text for context, -- between groups). `blocks` are the full source lines shown per URI: Edit evidence.
 */
export function repositorySourceResult(files: { uri: string; content: string }[], options: Pick<RepositoryGrepOptions, 'mode' | 'headLimit' | 'offset' | 'sourceGrep'>): RepositoryGrepOutcome & { blocks: Map<string, [number, number][]> } {
  const grep = options.sourceGrep;
  const rows: Row[] = [];
  const counts: [string, number][] = [];
  let matchingLines = 0;
  const separate = () => { if (rows.length && grep.contextBreaks) rows.push({ text: '--' }); };
  for (const file of files) {
    const found = grepItems(file.content, grep);
    if (!found.matchingLines) continue;
    counts.push([file.uri, found.matchingLines]);
    matchingLines += found.matchingLines;
    separate();
    for (const item of found.items) {
      if (item.separator) { rows.push({ text: '--' }); continue; }
      const text = grep.lineNumbers ? `${file.uri}${item.sep}${item.line}${item.sep}${item.text}` : `${file.uri}${item.sep}${item.text}`;
      rows.push({ text, uri: file.uri, item });
    }
  }
  let items: Row[];
  if (options.mode === 'files_with_matches') items = counts.map(([uri]) => ({ text: uri }));
  else if (options.mode === 'count') items = counts.map(([uri, count]) => ({ text: `${uri}:${count}` }));
  else items = rows;
  let { shown, cut, paging } = page(items, row => row.text, options);
  while (shown.length && shown.at(-1)!.text === '--' && !shown.at(-1)!.uri) shown = shown.slice(0, -1);
  while (shown.length && shown[0]!.text === '--' && !shown[0]!.uri) shown = shown.slice(1);
  const blocks = new Map<string, [number, number][]>();
  for (const uri of new Set(shown.map(row => row.uri).filter((uri): uri is string => uri !== undefined))) {
    blocks.set(uri, shownBlocks(shown.filter(row => row.uri === uri).map(row => row.item!)));
  }
  const content = shown.map(row => row.text).join('\n');
  const base = { files: counts.length, matchingLines, shown: shown.length, total: items.length, cut, blocks };
  if (options.mode === 'files_with_matches') return { ...base, result: { mode: 'files_with_matches', filenames: shown.map(row => row.text), numFiles: shown.length, totalFiles: counts.length, ...paging } };
  if (options.mode === 'count') return { ...base, result: { mode: 'count', numFiles: counts.length, filenames: [], content, numMatches: matchingLines, ...paging } };
  return { ...base, result: { mode: 'content', numFiles: counts.length, filenames: [], content, numLines: shown.length, ...paging } };
}
