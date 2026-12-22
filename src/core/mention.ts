// @abap: mentions in the prompt: typeahead rows while the name is typed, and the attached source once sent.
import type { FoundObject } from './objects.ts';
import type { ReadWindow } from './read.ts';

// Fewer name characters than this search too broadly to be worth a round trip per keystroke.
export const MENTION_MIN_CHARS = 3;
export const MENTION_ROWS = 15;
// A mention attaches the object whole, as a file mention does, when it fits these; a larger object attaches its
// outline instead (about 20x smaller at the limit, 75x for a 29,000-line class), never a first partial window.
export const MENTION_LINES = 2000;
export const MENTION_BYTES = 48 * 1024;
// ADT's object search returns at most this many rows; fewer means the prefix's list is complete.
const SEARCH_LIMIT = 50;

// Object types a mention can't attach: packages have no source, APIS rows describe another object.
const NOT_MENTIONABLE = new Set(['DEVC', 'APIS']);

/** The name prefix being typed in an @abap: token (uppercased), or null when the token isn't one to complete. */
export function mentionPrefix(token: string): string | null {
  const match = /^@abap:([A-Za-z0-9_/$]*)$/.exec(token);
  if (!match || match[1]!.length < MENTION_MIN_CHARS) return null;
  return match[1]!.toUpperCase();
}

/** Typeahead rows for the prefix: each writes @abap:<NAME>.<TYPE>; the exact name first, then shorter names. */
export function mentionSuggestions(found: readonly FoundObject[], prefix: string) {
  const seen = new Set<string>();
  const rows: { name: string; type: string; description: string }[] = [];
  for (const row of found) {
    const type = row.type.split('/')[0]!.toUpperCase(), name = row.name.toUpperCase();
    if (NOT_MENTIONABLE.has(type) || !name.startsWith(prefix) || /\s/.test(name)) continue;
    const key = `${name}.${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, type, description: [row.typeName ?? type, row.description].filter(Boolean).join(' · ') });
  }
  rows.sort((a, b) => Number(b.name === prefix) - Number(a.name === prefix) || a.name.length - b.name.length || a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
  return rows.slice(0, MENTION_ROWS).map(row => ({ text: `@abap:${row.name}.${row.type}`, label: `${row.name}.${row.type}`, description: row.description }));
}

/**
 * Rows for a prefix from an earlier, complete list of a shorter prefix (ADT returned fewer than its limit),
 * or undefined when a new search is needed.
 */
export function narrowed(cached: readonly FoundObject[] | undefined, cachedPrefix: string, prefix: string): FoundObject[] | undefined {
  if (!cached || cached.length >= SEARCH_LIMIT || !prefix.startsWith(cachedPrefix)) return undefined;
  return cached.filter(row => row.name.toUpperCase().startsWith(prefix));
}

export type Mention = { path: string; offset: number; limit: number | null };

/** abap:<NAME>[.<TYPE>], an AFF file name or a canonical URI, with an optional #L10 or #L10-20 fragment. */
export function parseMention(mention: string): Mention | null {
  const match = /^(abap:[^#\s]+?)[,;:.!?)\]]*(?:#L(\d+)(?:-(\d+))?)?$/.exec(mention.trim());
  if (!match) return null;
  const from = match[2] ? Number(match[2]) : 1, to = match[3] ? Number(match[3]) : undefined;
  if (from < 1 || (to !== undefined && to < from)) return null;
  return { path: match[1]!, offset: from, limit: to !== undefined ? to - from + 1 : match[2] ? 1 : null };
}

const encoder = new TextEncoder();
const LIMITS = `${MENTION_LINES.toLocaleString('en-US')} lines / ${MENTION_BYTES / 1024} KiB`;

/** An object's size as a person reads it: 29,039 lines (1.1 MB). */
export function mentionSize(content: string, totalLines: number): string {
  const bytes = encoder.encode(content).length;
  const shown = bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${totalLines.toLocaleString("en-US")} line${totalLines === 1 ? "" : "s"} (${shown})`;
}

/** What a mention attached, why, and what it counts as read: one line, the model's and the person's alike. */
export type MentionAttached = { kind: 'whole' | 'range' | 'outline' | 'partial'; summary: string };

export function attachedWhole(size: string): MentionAttached {
  return { kind: 'whole', summary: `whole source, ${size}` };
}
export function attachedRange(start: number, end: number, size: string): MentionAttached {
  return { kind: 'range', summary: `lines ${start}-${end} as mentioned, of ${size}` };
}
export function attachedOutline(size: string): MentionAttached {
  return { kind: 'outline', summary: `outline, not source: ${size} is over the ${LIMITS} a mention attaches whole` };
}
export function attachedSkeleton(size: string): MentionAttached {
  return { kind: 'outline', summary: `JSON skeleton, not the whole file: ${size} is over the ${LIMITS} a mention attaches whole` };
}
export function attachedPartial(start: number, end: number, size: string, reason: string): MentionAttached {
  return { kind: 'partial', summary: `lines ${start}-${end} only, of ${size}: over the ${LIMITS} a mention attaches whole, and ${reason}` };
}

/** The block the model reads for a mention: where the source comes from, then its lines numbered as Read shows them. */
export function mentionContext(mention: string, destination: string, uri: string, versionNote: string, attached: MentionAttached, metadata: string, window: ReadWindow): string {
  const numbered = window.lines.map((line, index) => `${window.start + index}\t${line}`).join('\n');
  return [
    `Mentioned @${mention}: remote ABAP source (${destination}).`,
    `URI: ${uri}`, versionNote, `Attached: ${attached.summary}.`, metadata,
    'Line-number prefixes are display only, not part of old_string; these lines count as read for Edit.',
    '', numbered,
  ].join('\n');
}

/** The block for a JSON file too large to attach whole: its skeleton (valid JSON), what was cut, how to get the rest. */
export function mentionSkeletonContext(mention: string, destination: string, uri: string, versionNote: string, attached: MentionAttached, legend: string[], skeleton: string): string {
  return [
    `Mentioned @${mention}: remote ABAP source (${destination}).`,
    `URI: ${uri}`, versionNote, `Attached: ${attached.summary}.`,
    'No lines count as read for Edit.', ...legend,
    '', skeleton,
  ].join('\n');
}

/** The block for an object too large to attach whole: its outline, and how to get at the source. */
export function mentionOutlineContext(mention: string, destination: string, uri: string, versionNote: string, attached: MentionAttached, outline: string): string {
  const bare = mention.replace(/#.*$/, '');
  return [
    `Mentioned @${mention}: remote ABAP source (${destination}).`,
    `URI: ${uri}`, versionNote, `Attached: ${attached.summary}.`,
    `No lines count as read for Edit. Read a body with offset/limit from the outline, or mention @${bare}#L<from>-<to>.`,
    '', outline,
  ].join('\n');
}
