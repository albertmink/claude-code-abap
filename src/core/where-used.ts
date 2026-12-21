// Where-used from the ADT LS's locations, computed rather than guessed: each hit's kind from the statement at its line
// (declaration, implementation, redefinition, call, use), the second hit ADT gives for NEW x( ) folded into one, and
// the implementations of a method among definitions or references. Pure: the caller fetches the hit files.
import { statementAt } from './ls-symbols.ts';

/** A location's start, zero-based, and the location as ADT gave it (Location or LocationLink), for its range. */
export type LocationHit = { uri: string; line: number; character: number; location?: unknown };
export type HitKind = 'declaration' | 'implementation' | 'redefinition' | 'call' | 'use' | 'package interface';
export type KindedHit = LocationHit & { kind?: HitKind };

export function locationHits(value: unknown): LocationHit[] {
  const locations: unknown[] = value ? (Array.isArray(value) ? value : [value]) : [];
  const hits: LocationHit[] = [];
  for (const location of locations) {
    if (!location || typeof location !== 'object') continue;
    const loc = location as Record<string, unknown>;
    const uri = (loc.targetUri ?? loc.uri) as unknown;
    const range = (loc.targetSelectionRange ?? loc.targetRange ?? loc.range) as { start?: { line?: unknown; character?: unknown } } | undefined;
    const line = range?.start?.line, character = range?.start?.character;
    if (typeof uri !== 'string' || !Number.isSafeInteger(line) || !Number.isSafeInteger(character)) continue;
    hits.push({ uri, line: line as number, character: character as number, location });
  }
  return hits;
}

/** The name a method is known by in its own declaration: the part after the last ~ (if_x~run is RUN). */
export const memberName = (word: string) => word.slice(word.lastIndexOf('~') + 1).toUpperCase();

const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const packageInterface = (uri: string) => /\.pinf[a-z]*\.jsonc?$/i.test(uri.split(/[?#]/)[0]!);

/**
 * A hit's kind from the statement at its line. `name` is the symbol asked about, without an interface prefix.
 * Undefined when the line is not there (the file could not be read, or ADT points past its end).
 */
export function hitKind(hit: LocationHit, lines: string[] | undefined, name: string): HitKind | undefined {
  if (packageInterface(hit.uri)) return 'package interface';
  const text = lines?.[hit.line];
  if (text === undefined) return undefined;
  const statement = statementAt(lines!, hit.line, hit.character);
  const word = /^[a-z-]+/.exec(statement)?.[0] ?? '';
  const own = new RegExp(`^${word} (?:[\\w/]+~)*${escape(name.toLowerCase())}\\b`);
  if (word === 'method' && own.test(statement)) return 'implementation';
  if ((word === 'methods' || word === 'class-methods') && / redefinition\b/.test(statement)) return 'redefinition';
  if (['methods', 'class-methods', 'data', 'class-data', 'constants', 'types', 'events', 'class-events'].includes(word)) {
    // The symbol's own declaration, alone or in a chain (methods: a, b): the name follows the keyword or a comma.
    const chained = new RegExp(`(?:^${word}:?|,) (?:[\\w/]+~)*${escape(name.toLowerCase())}\\b`);
    if (chained.test(statement)) return 'declaration';
  }
  if ((word === 'class' || word === 'interface') && new RegExp(`^${word} ${escape(name.toLowerCase())}\\b(?! (?:deferred|load)\\b)`).test(statement)
    && (word === 'interface' || / definition\b/.test(statement))) return 'declaration';
  const before = text.slice(0, hit.character);
  if (/(->|=>|~)\s*$/.test(before) && /^[\w/~]+\s*\(/.test(text.slice(hit.character))) return 'call';
  if (/\bcall\s+method\s+(\S+(->|=>))?$/i.test(before)) return 'call';
  return 'use';
}

/** Whether a hit is the NEW of NEW x( ): ADT reports the constructor there and the class name a few columns on. */
const isNewOf = (hit: LocationHit, lines: string[] | undefined, hits: LocationHit[]) =>
  /^new\s+/i.test(lines?.[hit.line]?.slice(hit.character) ?? '')
  && hits.some(other => other !== hit && other.uri === hit.uri && other.line === hit.line && other.character > hit.character && other.character <= hit.character + 12);

/**
 * The hits with their kinds, the NEW hit of each NEW x( ) left out. `sources` holds the lines of the files that were
 * read; a hit in any other file keeps no kind.
 */
export function kindedHits(hits: LocationHit[], sources: Map<string, string[]>, name: string): { hits: KindedHit[]; folded: number } {
  const kept: KindedHit[] = [];
  let folded = 0;
  for (const hit of hits) {
    const lines = sources.get(hit.uri);
    if (isNewOf(hit, lines, hits)) { folded++; continue; }
    const kind = hitKind(hit, lines, name);
    kept.push(kind ? { ...hit, kind } : { ...hit });
  }
  return { hits: kept, folded };
}

const KIND_ORDER: HitKind[] = ['declaration', 'implementation', 'redefinition', 'call', 'use', 'package interface'];
// Singular and plural per kind.
const KIND_NOUN: Record<HitKind, [string, string]> = {
  declaration: ['declaration', 'declarations'], implementation: ['implementation', 'implementations'], redefinition: ['redefinition', 'redefinitions'],
  call: ['call', 'calls'], use: ['other use', 'other uses'], 'package interface': ['package interface entry', 'package interface entries'],
};

/** "1 declaration, 6 implementations, 80 calls, …" in a fixed order; kinds that don't occur are left out. */
export function kindSummary(hits: KindedHit[]): string {
  const counts = new Map<HitKind, number>();
  for (const hit of hits) if (hit.kind) counts.set(hit.kind, (counts.get(hit.kind) ?? 0) + 1);
  return KIND_ORDER.filter(kind => counts.has(kind)).map(kind => `${counts.get(kind)} ${KIND_NOUN[kind][counts.get(kind) === 1 ? 0 : 1]}`).join(', ');
}

/** A call among the hits, to ask ADT for definitions there: on a call ADT returns the implementations it knows. */
export const firstCall = (hits: KindedHit[]) => hits.find(hit => hit.kind === 'call');
