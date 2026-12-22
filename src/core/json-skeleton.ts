// AFF JSON files (.msag.json, .enho.json, .doma.json, …) too large to attach or show whole: a skeleton that is still
// valid JSON (every object and key as in the file, long arrays cut to their first items), the cut arrays with their
// item counts and line spans, and where in the structure a partial Read window ends.

/** Arrays longer than this are cut in the skeleton. */
export const JSON_ARRAY_KEEP_OVER = 5;
const KEPT_ITEMS = [3, 1];

export const isJsonFile = (uri: string) => /\.jsonc?$/i.test(uri.replace(/[?#].*$/, ''));

type Container = { path: string; kind: 'object' | 'array'; startLine: number; endLine: number; count: number; itemStarts: number[] };

/** Every object and array of a JSON text with its path and one-based line span, in document order of their ends. */
function containers(text: string): Container[] {
  const done: Container[] = [];
  const stack: (Container & { key?: string })[] = [];
  let line = 1;
  const valueStarts = () => {
    const top = stack.at(-1);
    if (!top) return '';
    if (top.kind === 'array') { top.itemStarts.push(line); return `${top.path}[${top.count++}]`; }
    top.count++;
    const key = top.key ?? '';
    return top.path ? `${top.path}.${key}` : key;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\n') { line++; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; i--; continue; }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') line++; i++; }
      i++; continue;
    }
    if (c === '"') {
      let j = i + 1, value = '';
      while (j < text.length && text[j] !== '"') { if (text[j] === '\\') { value += text[j]! + (text[j + 1] ?? ''); j += 2; } else value += text[j++]; }
      const top = stack.at(-1);
      // A string in an object is a key when a colon follows.
      let k = j + 1;
      while (k < text.length && /\s/.test(text[k]!)) k++;
      if (top?.kind === 'object' && text[k] === ':') top.key = value;
      else valueStarts();
      i = j; continue;
    }
    if (c === '{' || c === '[') {
      const path = valueStarts();
      stack.push({ path, kind: c === '{' ? 'object' : 'array', startLine: line, endLine: line, count: 0, itemStarts: [] });
      continue;
    }
    if (c === '}' || c === ']') {
      const top = stack.pop();
      if (top) { top.endLine = line; delete top.key; done.push(top); }
      continue;
    }
    if (/[-0-9tfn]/.test(c)) {
      valueStarts();
      while (i + 1 < text.length && /[-+0-9.eEa-z]/.test(text[i + 1]!)) i++;
    }
  }
  return done;
}

function parse(text: string): unknown | undefined {
  try { return JSON.parse(text); } catch { /* fall through */ }
  // .jsonc: comments out, then once more.
  try { return JSON.parse(text.replace(/\/\*[\s\S]*?\*\/|("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (match, string) => string ?? '')); } catch { return undefined; }
}

function prune(value: unknown, keep: number): unknown {
  if (Array.isArray(value)) return (value.length > JSON_ARRAY_KEEP_OVER ? value.slice(0, keep) : value).map(item => prune(item, keep));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, prune(item, keep)]));
  return value;
}

export type CutArray = { path: string; items: number; kept: number; startLine: number; endLine: number; hint?: string };
export type JsonSkeleton = { skeleton: string; cut: CutArray[]; totalLines: number };

const bytes = (text: string) => new TextEncoder().encode(text).length;
const quote = (value: unknown) => JSON.stringify(value);

/** A Grep that finds one item of an array of objects by its first scalar property, e.g. "number": "000". */
function itemHint(items: unknown[]): string | undefined {
  const first = items[0];
  if (!first || typeof first !== 'object' || Array.isArray(first)) return undefined;
  const entry = Object.entries(first).find(([, value]) => typeof value === 'string' || typeof value === 'number');
  return entry ? `Grep for ${quote(entry[0])}: ${quote(entry[1])} finds one` : undefined;
}

function valueAt(root: unknown, path: string): unknown {
  let value: unknown = root;
  for (const part of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    if (typeof value === 'object' && value !== null) {
      value = part.startsWith('[') ? (value as Record<string, unknown>)[Number(part.slice(1, -1))] : (value as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return value;
}

/**
 * The skeleton of a JSON text within `budget` bytes: arrays over JSON_ARRAY_KEEP_OVER items keep their first 3 (then
 * 1) items, recursively. Undefined when the text is not JSON or even the smallest skeleton is over the budget.
 */
export function jsonSkeleton(text: string, budget: number): JsonSkeleton | undefined {
  const root = parse(text);
  if (root === undefined) return undefined;
  const arrays = containers(text).filter(container => container.kind === 'array');
  const totalLines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  for (const keep of KEPT_ITEMS) {
    const skeleton = JSON.stringify(prune(root, keep), null, 2);
    if (bytes(skeleton) > budget) continue;
    // Only arrays the skeleton still shows: not those inside an item that was cut away.
    const shown = (path: string) => !/\[(\d+)\]/.test(path) || [...path.matchAll(/\[(\d+)\]/g)].every(match => Number(match[1]) < keep);
    const cut = arrays.filter(array => array.count > JSON_ARRAY_KEEP_OVER && shown(array.path))
      .sort((a, b) => a.startLine - b.startLine)
      .map(array => ({ path: array.path || '(root)', items: array.count, kept: keep, startLine: array.startLine, endLine: array.endLine,
        hint: itemHint((valueAt(root, array.path) as unknown[]) ?? []) }));
    return { skeleton, cut, totalLines };
  }
  return undefined;
}

/** The lines that explain a skeleton: what was cut and how to get at the rest. */
export function skeletonLegend(found: JsonSkeleton): string[] {
  if (!found.cut.length) return ['Nothing cut: the skeleton is the whole document.'];
  return [
    `The skeleton is valid JSON: every object and key as in the file; each array over ${JSON_ARRAY_KEEP_OVER} items keeps its first ${found.cut[0]!.kept}. Cut arrays:`,
    ...found.cut.map(array => `  ${array.path}: ${array.items.toLocaleString('en-US')} items, lines ${array.startLine}-${array.endLine}${array.hint ? `; ${array.hint}` : ''}`),
    'Read a range with offset/limit; a window of the file is not valid JSON on its own.',
  ];
}

/** Where a line of a JSON text sits in its structure: messages[48] of 937, or undefined at the top level. */
export function jsonPathAt(text: string, line: number): string | undefined {
  const around = containers(text).filter(container => container.startLine <= line && line <= container.endLine && container.path);
  if (!around.length) return undefined;
  const deepest = around.reduce((a, b) => (b.startLine >= a.startLine && b.endLine <= a.endLine ? b : a));
  const parent = around.filter(container => container.kind === 'array' && deepest.path.startsWith(`${container.path}[`))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (deepest.kind === 'array') {
    const index = deepest.itemStarts.filter(start => start <= line).length - 1;
    return index >= 0 ? `${deepest.path}[${index}] of ${deepest.count}` : deepest.path;
  }
  return parent ? `${deepest.path} of ${parent.count}` : deepest.path;
}
