// The ADT language server's textDocument/documentSymbol answer (hierarchical LSP DocumentSymbols, zero-based ranges)
// as the flat AdtSymbol list adt-dev's abap_object_get_document_symbols gives, so both feed the same outline.
// adt-dev 1.2.1 has outlines for class and interface sources only; programs, function modules and function group
// includes take this path. The LS names neither kinds ABAP knows (a FORM and a function module are both Function)
// nor visibility, so both come from the statement at each range's start.
import type { AdtSymbol, SymbolFilter } from './lsp-format.ts';

type Position = { line: number; character: number };
type LsSymbol = { name: string; kind: number; range: { start: Position; end: Position }; children?: LsSymbol[] };
type Found = AdtSymbol & { startLine: number; endLine: number };

// LSP SymbolKind numbers, for statements whose keyword says nothing.
const LSP_KIND: Record<number, string> = { 5: 'class', 6: 'method', 8: 'attribute', 9: 'constructor', 11: 'interface', 12: 'function', 13: 'attribute', 14: 'constant', 24: 'event' };
const DECLARATION: Record<string, string> = {
  data: 'attribute', 'class-data': 'attribute', statics: 'attribute', constants: 'constant', types: 'type', events: 'event', 'class-events': 'event',
};
// Bodies: what lies inside them (local data, local types) is not part of the outline, as with adt-dev.
const BODY_KINDS = new Set(['method', 'testmethod', 'constructor', 'function', 'form', 'module', 'macro', 'eventblock']);
// Event blocks of a program, by their first words.
const EVENT_BLOCK = /^(load-of-program|initialization|start-of-selection|end-of-selection|top-of-page|end-of-page|at\s+(selection-screen|line-selection|user-command|pf\d+))\b/;

const isSymbol = (value: unknown): value is LsSymbol => {
  if (!value || typeof value !== 'object') return false;
  const symbol = value as Record<string, unknown>, range = symbol.range as Record<string, unknown> | undefined;
  const line = (position: unknown) => Number.isSafeInteger((position as Position | undefined)?.line) && (position as Position).line >= 0;
  return typeof symbol.name === 'string' && symbol.name !== '' && typeof symbol.kind === 'number' && !!range && line(range.start) && line(range.end);
};

// A source line without its comment and the contents of its literals, so a period in either ends no statement.
const code = (line: string) => /^\*/.test(line) ? '' : line.replace(/'[^']*'|`[^`]*`|\|[^|]*\|/g, "''").replace(/".*$/, '');
// How far back a statement's start is looked for (a long chained DATA: or TYPES: block).
const STATEMENT_LINES = 400;

/**
 * The statement a position lies in, lower case, comments out, from its start (after the previous period) to its
 * period. The LS's range of a name in a chain (types: a, b) starts at the name; the chain's keyword is the start.
 */
export function statementAt(lines: string[], line: number, character: number): string {
  let startLine = line, startCharacter = 0;
  search: for (let index = line; index >= Math.max(0, line - STATEMENT_LINES); index--) {
    const text = code(lines[index] ?? '');
    const before = index === line ? text.slice(0, character) : text;
    const period = before.lastIndexOf('.');
    if (period >= 0) { startLine = index; startCharacter = period + 1; break search; }
    startLine = index;
  }
  let text = '';
  for (let index = startLine; index < Math.min(lines.length, startLine + STATEMENT_LINES); index++) {
    const part = index === startLine ? code(lines[index]!).slice(startCharacter) : code(lines[index]!);
    const period = part.indexOf('.');
    text += ` ${period < 0 ? part : part.slice(0, period)}`;
    if (period >= 0) break;
  }
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The visibility of a line inside a class definition: the last "<visibility> section." above it. */
function sectionOf(lines: string[], from: number, line: number): string | undefined {
  for (let index = line; index >= from; index--) {
    const match = /^\s*(public|protected|private)\s+section\b/i.exec(lines[index] ?? '');
    if (match) return match[1]!.toLowerCase();
  }
  return undefined;
}

/**
 * The LS's document symbols for a file whose source is `content`, flattened to adt-dev's shape: one-based inclusive
 * startLine/endLine, kind from the statement (class/testclass with section definition or implementation, method,
 * testmethod, constructor, form, function, module, macro, eventblock, attribute, constant, type, event), visibility
 * from the class definition's sections. `filter` is applied here, since the LS takes none.
 */
export function lsSymbols(value: unknown, content: string, filter?: SymbolFilter): AdtSymbol[] {
  if (!Array.isArray(value)) throw new Error(`the ADT language server answered no document symbols: ${JSON.stringify(value).slice(0, 200)}`);
  const lines = content.split(/\r?\n/);
  const found: Found[] = [];
  // Class definitions by name: their line range, whether FOR TESTING; implementations take both from them.
  const definitions = new Map<string, { from: number; to: number; testing: boolean }>();
  const pending: { symbol: Found; owner?: string }[] = [];

  const visit = (symbols: unknown[], owner?: string) => {
    for (const symbol of symbols.filter(isSymbol)) {
      const statement = statementAt(lines, symbol.range.start.line, symbol.range.start.character ?? 0);
      const word = /^[a-z-]+/.exec(statement)?.[0] ?? '';
      const startLine = symbol.range.start.line + 1, endLine = Math.max(startLine, symbol.range.end.line + 1);
      const base = { name: symbol.name.toUpperCase(), startLine, endLine };
      let entry: Found | undefined;
      if (word === 'class' && / (definition|implementation)\b/.test(statement)) {
        const section = / implementation\b/.test(statement) ? 'implementation' : 'definition';
        if (section === 'definition') definitions.set(base.name, { from: startLine, to: endLine, testing: / for testing\b/.test(statement) });
        entry = { ...base, kind: 'class', section };
      } else if (word === 'interface') {
        entry = { ...base, kind: 'interface' };
      } else if (word === 'method') {
        entry = { ...base, kind: /^(class_)?constructor$/i.test(symbol.name) ? 'constructor' : 'method' };
      } else if (['methods', 'class-methods', 'interfaces', 'aliases'].includes(word)) {
        // Declarations adt-dev doesn't list: a method appears once, by its implementation.
        continue;
      } else if (word === 'form' || word === 'function' || word === 'module') {
        entry = { ...base, kind: word };
      } else if (word === 'define') {
        entry = { ...base, kind: 'macro' };
      } else if (DECLARATION[word]) {
        entry = { ...base, kind: DECLARATION[word]! };
      } else if (EVENT_BLOCK.test(statement)) {
        entry = { ...base, kind: 'eventblock' };
      } else {
        entry = { ...base, kind: LSP_KIND[symbol.kind] ?? 'symbol' };
      }
      found.push(entry);
      pending.push({ symbol: entry, owner });
      const container = entry.kind === 'class' || entry.kind === 'interface';
      if (!BODY_KINDS.has(entry.kind) && Array.isArray(symbol.children)) visit(symbol.children, container ? entry.name : owner);
    }
  };
  visit(value);

  for (const { symbol, owner } of pending) {
    const definition = owner ? definitions.get(owner) : undefined;
    if (symbol.kind === 'class') {
      const own = definitions.get(symbol.name);
      if (own?.testing) symbol.kind = 'testclass';
      continue;
    }
    if (!owner) continue;
    if (!definition) { symbol.visibility = 'public'; continue; } // interface members
    if (symbol.startLine >= definition.from && symbol.startLine <= definition.to) {
      const visibility = sectionOf(lines, definition.from - 1, symbol.startLine - 1);
      if (visibility) symbol.visibility = visibility;
      continue;
    }
    // An interface method's implementation (lif_a~run): interface components are public.
    if (symbol.name.includes('~')) { symbol.visibility = 'public'; continue; }
    // An implementation's method: visibility and FOR TESTING from its declaration in the definition.
    const declared = new RegExp(`^\\s*(?:(?:class-)?methods\\s*:?\\s*)?${escape(symbol.name)}\\b`, 'i');
    for (let index = definition.from - 1; index < definition.to; index++) {
      if (!declared.test(lines[index] ?? '')) continue;
      const visibility = sectionOf(lines, definition.from - 1, index);
      if (visibility) symbol.visibility = visibility;
      if (symbol.kind === 'method' && / for testing\b/.test(statementAt(lines, index, 0))) symbol.kind = 'testmethod';
      break;
    }
  }

  const kinds = filter?.kinds, name = filter?.namePattern ? new RegExp(filter.namePattern, 'i') : undefined;
  return found.filter(symbol => (!kinds || kinds.includes(symbol.kind)) && (!name || name.test(symbol.name)));
}

/** Files adt-dev's document symbols cover (class and interface sources); the ADT LS outlines the other ABAP sources. */
export const adtDevOutlines = (uri: string) => /\.(clas|intf)(\.[a-z_]+)?\.abap$/i.test(uri.split(/[?#]/)[0]!);
