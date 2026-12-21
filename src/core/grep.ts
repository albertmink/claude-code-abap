// Native Grep over one remote ABAP file, searched in memory over the full saved source.
// Output mirrors Claude's built-in Grep (ripgrep) result for a single file. Ported from abap-lsp grep.mjs.
import { sourceLines } from './lines.ts';

export const DEFAULT_HEAD_LIMIT = 250;
// Claude's native Grep persists results above 20 000 characters to a file; stay inline.
export const GREP_CHARS = 20000;
const MODES = ['content', 'files_with_matches', 'count'] as const;

export type GrepOptions = {
  mode: typeof MODES[number]; explicitMode: boolean;
  before: number; after: number; contextBreaks: boolean;
  lineNumbers: boolean; ignoreCase: boolean; onlyMatching: boolean; multiline: boolean;
  headLimit?: number; offset: number; regex: RegExp;
};
export type GrepItem = Item;
type Item = { separator: true } | { separator?: false; line: number; sep: ':' | '-'; text: string; partial?: boolean };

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

export function grepOptions(input: Record<string, unknown>): GrepOptions {
  if (typeof input.pattern !== 'string' || input.pattern === '') throw new Error('Grep requires a non-empty pattern');
  if (input.glob || input.type) throw new Error('Grep on abap:<NAME> searches exactly one ABAP object; glob and type are not supported there. To search across objects, use path "abap:" with glob naming packages (e.g. glob: "SEOK"). Use mcp__abap__search to find objects by name.');
  // A remote path is one file, where files_with_matches says nothing useful: default to content.
  const mode = (input.output_mode ?? 'content') as GrepOptions['mode'];
  if (!MODES.includes(mode)) throw new Error(`output_mode must be one of ${MODES.join(', ')}`);
  const both = count(input, 'context') || count(input, '-C');
  // ABAP keywords and identifiers are case-insensitive and source casing varies: match any case
  // unless -i: false asks for exact case. A leading (?i), which JavaScript rejects, means the same.
  const inline = /^\(\?i\)/.exec(input.pattern);
  const pattern = inline ? input.pattern.slice(inline[0].length) : input.pattern;
  if (!pattern) throw new Error('Grep requires a non-empty pattern');
  const ignoreCase = inline ? true : flag(input, '-i', true), multiline = flag(input, 'multiline', false);
  let regex: RegExp;
  try { regex = new RegExp(pattern, `gu${ignoreCase ? 'i' : ''}${multiline ? 'ms' : ''}`); }
  catch (error) { throw new Error(`Invalid Grep pattern (JavaScript regular expression, u flag): ${(error as Error).message}`); }
  return {
    mode, explicitMode: input.output_mode !== undefined,
    before: both ?? count(input, '-B') ?? 0, after: both ?? count(input, '-A') ?? 0,
    contextBreaks: [input.context, input['-C'], input['-B'], input['-A']].some(value => typeof value === 'number' && value > 0),
    lineNumbers: flag(input, '-n', true), ignoreCase, onlyMatching: flag(input, '-o', false), multiline,
    headLimit: count(input, 'head_limit'), offset: count(input, 'offset') ?? 0, regex,
  };
}

/** Matching line numbers (one-based) with the matched parts per line. */
export function findMatches(lines: string[], options: GrepOptions): Map<number, string[]> {
  const matched = new Map<number, string[]>();
  const add = (line: number, part?: string) => {
    if (!matched.has(line)) matched.set(line, []);
    if (part !== undefined) matched.get(line)!.push(part);
  };
  if (options.multiline) {
    const text = lines.join('\n');
    const starts = [0];
    for (let index = 0; index < text.length; index++) if (text[index] === '\n') starts.push(index + 1);
    const lineAt = (position: number) => {
      let low = 0, high = starts.length - 1;
      while (low < high) { const middle = Math.ceil((low + high) / 2); if (starts[middle]! <= position) low = middle; else high = middle - 1; }
      return low + 1;
    };
    for (const match of text.matchAll(options.regex)) {
      if (match[0] === '' && options.onlyMatching) continue;
      const first = lineAt(match.index!), last = lineAt(match.index! + Math.max(0, match[0].length - 1));
      add(first, match[0] || undefined);
      for (let line = first + 1; line <= last; line++) add(line);
    }
  } else {
    lines.forEach((text, index) => {
      options.regex.lastIndex = 0;
      for (const match of text.matchAll(options.regex)) {
        if (match[0] === '') { if (!options.onlyMatching) add(index + 1); continue; }
        add(index + 1, match[0]);
      }
    });
  }
  return matched;
}

function contentItems(lines: string[], matched: Map<number, string[]>, options: GrepOptions): Item[] {
  const items: Item[] = [];
  if (options.onlyMatching) {
    for (const [line, parts] of [...matched].sort((a, b) => a[0] - b[0])) {
      for (const part of parts) items.push({ line, sep: ':', text: part, partial: true });
    }
    return items;
  }
  let previousEnd = 0;
  for (const line of [...matched.keys()].sort((a, b) => a - b)) {
    const start = Math.max(1, line - options.before, previousEnd + 1);
    const end = Math.min(lines.length, line + options.after);
    if (start > end) continue;
    if (previousEnd && start > previousEnd + 1 && options.contextBreaks) items.push({ separator: true });
    for (let current = start; current <= end; current++) {
      items.push({ line: current, sep: matched.has(current) ? ':' : '-', text: lines[current - 1]! });
    }
    previousEnd = end;
  }
  return items;
}

export function render(item: Item, options: GrepOptions): string {
  if (item.separator) return '--';
  return options.lineNumbers ? `${item.line}${item.sep}${item.text}` : item.text;
}

/** head_limit/offset like native Grep, then a whole-line cut to the inline character budget. */
function pageItems(items: Item[], options: GrepOptions) {
  const limit = options.headLimit ?? DEFAULT_HEAD_LIMIT;
  const sliced = options.headLimit === 0 ? items.slice(options.offset) : items.slice(options.offset, options.offset + limit);
  const appliedLimit = options.headLimit !== 0 && items.length - options.offset > limit ? limit : undefined;
  let delivered = sliced, chars = 0, cut = false;
  for (let index = 0; index < sliced.length; index++) {
    chars += render(sliced[index]!, options).length + (index ? 1 : 0);
    if (chars > GREP_CHARS) { delivered = sliced.slice(0, index); cut = true; break; }
  }
  while (delivered.length && delivered.at(-1)!.separator) delivered = delivered.slice(0, -1);
  while (delivered.length && delivered[0]!.separator) delivered = delivered.slice(1);
  return { delivered, appliedLimit, cut };
}

/** Contiguous full source lines that were shown, as [start, end] pairs: Edit evidence. */
export function shownBlocks(delivered: Item[]): [number, number][] {
  const blocks: [number, number][] = [];
  for (const item of delivered) {
    if (item.separator || item.partial) continue;
    const last = blocks.at(-1);
    if (last && item.line === last[1] + 1) last[1] = item.line;
    else blocks.push([item.line, item.line]);
  }
  return blocks;
}

export type GrepResult = {
  mode: 'content' | 'count' | 'files_with_matches';
  content?: string;
  numLines?: number;
  numMatches?: number;
  numFiles: number;
  filenames: string[];
  totalFiles?: number;
  totalLines?: number;
  appliedLimit?: number;
  appliedOffset?: number;
};

export type GrepOutcome = {
  result: GrepResult; matchingLines: number; totalLines: number;
  blocks: [number, number][]; totalItems?: number; deliveredItems?: number; cut?: boolean;
};

/** The content lines (with context and separators) of one source, before paging. */
export function grepItems(content: string, options: GrepOptions): { items: Item[]; matchingLines: number } {
  const { lines } = sourceLines(content);
  const matched = findMatches(lines, options);
  return { items: contentItems(lines, matched, options), matchingLines: matched.size };
}

export function grepSource(content: string, uri: string, options: GrepOptions): GrepOutcome {
  const { lines } = sourceLines(content);
  const matched = findMatches(lines, options);
  const matchingLines = matched.size, totalLines = lines.length;
  if (options.mode === 'files_with_matches') {
    const filenames = matchingLines && options.offset === 0 ? [uri] : [];
    return { matchingLines, totalLines, blocks: [], result: { mode: 'files_with_matches', filenames, numFiles: filenames.length, totalFiles: matchingLines ? 1 : 0 } };
  }
  if (options.mode === 'count') {
    const text = matchingLines && options.offset === 0 ? `${uri}:${matchingLines}` : '';
    return { matchingLines, totalLines, blocks: [], result: { mode: 'count', numFiles: matchingLines ? 1 : 0, filenames: [], content: text, numMatches: matchingLines } };
  }
  const items = contentItems(lines, matched, options);
  const { delivered, appliedLimit, cut } = pageItems(items, options);
  return {
    matchingLines, totalLines, cut, totalItems: items.length, deliveredItems: delivered.length, blocks: shownBlocks(delivered),
    result: {
      mode: 'content', numFiles: 0, filenames: [], content: delivered.map(item => render(item, options)).join('\n'),
      numLines: delivered.length, totalLines: items.length,
      ...(appliedLimit !== undefined || cut ? { appliedLimit: appliedLimit ?? delivered.length } : {}),
      ...(options.offset > 0 ? { appliedOffset: options.offset } : {}),
    },
  };
}
