// Edit evidence: only source actually shown to Claude may be replaced, and only while it is unchanged.
// Each object keeps the SHA-256 of the full saved source it was shown from, plus the shown line ranges.
// Any change to the saved source (by anyone) makes all of its evidence stale, so Edit refuses and asks
// for a reread instead of overwriting.
import { sourceLines } from './lines.ts';

type Entry = { hash: string; ranges: [number, number][] };
const MAX_OBJECTS = 128, MAX_RANGES = 256;

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Lines an old_string occurrence touches, one-based inclusive; a '\n' belongs to the line it ends. */
export function replacementRanges(content: string, oldString: string): [number, number][] {
  if (!oldString) return content === '' ? [[1, 0]] : [];
  const ranges: [number, number][] = [];
  let from = 0, line = 1, scanned = 0;
  for (;;) {
    const start = content.indexOf(oldString, from);
    if (start < 0) return ranges;
    for (; scanned < start; scanned++) if (content[scanned] === '\n') line++;
    const first = line;
    let last = line;
    for (let index = start; index < start + oldString.length - 1; index++) if (content[index] === '\n') last++;
    ranges.push([first, last]);
    from = start + oldString.length;
  }
}

/**
 * Lines the new_string text occupies in the source after a replacement (one-based inclusive), mirroring
 * String.replace/replaceAll of a literal: non-overlapping occurrences from the left.
 */
export function replacedRanges(before: string, oldString: string, newString: string, replaceAll: boolean): [number, number][] {
  if (!oldString) return [];
  const starts: number[] = [];
  for (let from = 0; ;) {
    const start = before.indexOf(oldString, from);
    if (start < 0) break;
    starts.push(start);
    if (!replaceAll) break;
    from = start + oldString.length;
  }
  const shift = newString.length - oldString.length;
  const after = replaceAll ? before.replaceAll(oldString, () => newString) : before.replace(oldString, () => newString);
  const ranges: [number, number][] = [];
  let line = 1, scanned = 0;
  starts.forEach((start, index) => {
    const position = start + index * shift;
    for (; scanned < position; scanned++) if (after[scanned] === '\n') line++;
    let last = line;
    for (let at = position; at < position + newString.length - 1; at++) if (after[at] === '\n') last++;
    ranges.push([line, last]);
  });
  return ranges;
}

export class Evidence {
  private entries = new Map<string, Entry>();
  // Objects whose shown source was used up by a save (or an uncertain save) since it was shown.
  private saved = new Set<string>();

  /** Record lines start..end as shown from this exact full source. */
  async record(uri: string, content: string, start: number, end: number): Promise<void> {
    const hash = await sha256(content);
    this.saved.delete(uri);
    let entry = this.entries.get(uri);
    if (!entry || entry.hash !== hash) entry = { hash, ranges: [] };
    entry.ranges.push([start, end]);
    if (entry.ranges.length > MAX_RANGES) entry.ranges.shift();
    this.entries.delete(uri);
    this.entries.set(uri, entry);
    while (this.entries.size > MAX_OBJECTS) this.entries.delete(this.entries.keys().next().value!);
  }

  delete(uri: string): void { this.entries.delete(uri); }
  /** After a save attempt: what was shown no longer counts, and the refusal says why. */
  invalidate(uri: string): void { this.entries.delete(uri); this.saved.add(uri); }
  clear(): void { this.entries.clear(); this.saved.clear(); }

  /** Throws unless every needed line was shown from source identical to `content`. */
  async require(uri: string, content: string, needed: [number, number][]): Promise<void> {
    const ask = needed.map(([a, b]) => a >= b ? `${a}` : `${a}-${b}`).join(', ');
    const entry = this.entries.get(uri);
    if (!entry) {
      throw new Error(this.saved.has(uri)
        ? `The object was saved since its lines were last shown (by an earlier Edit), so they no longer count. Read (or Grep) lines ${ask} again before editing.`
        : `Nothing of this object has been shown yet. Read (or Grep) lines ${ask} before editing.`);
    }
    if (entry.hash !== await sha256(content)) {
      this.entries.delete(uri);
      throw new Error(`The saved source changed since it was shown. Read lines ${ask} again before editing; nothing was saved.`);
    }
    const sorted = [...entry.ranges].sort((x, y) => x[0] - y[0]);
    for (const [first, last] of needed) {
      let next = first;
      for (const [start, end] of sorted) {
        if (next > last) break;
        if (start <= next && end >= next) next = end + 1;
      }
      if (next <= last) throw new Error(`old_string reaches beyond the lines shown (line ${next} was not shown). Read lines ${ask} before editing; line-number prefixes are not part of old_string.`);
    }
  }
}

/** Every line of the source, for whole-file replacement. */
export function wholeFile(content: string): [number, number][] {
  return [[1, sourceLines(content).lines.length]];
}
