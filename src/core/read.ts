// Native Read over a full source snapshot: offset/limit windows within a fixed byte budget.
import { sourceLines } from './lines.ts';

export const DEFAULT_READ_LINES = 200;
export const READ_BYTES = 32 * 1024;
export const LARGE_READ_BYTES = 256 * 1024;
// Room kept for the result's context lines (URI, range, Continue).
const METADATA_BYTES = 2048;

export type ReadOptions = { offset: number; limit: number | null; allowLarge: boolean; budget: number };
export type ReadWindow = {
  start: number; end: number; totalLines: number; lines: string[]; content: string;
  eof: boolean; cause?: 'line limit' | 'output byte limit';
};

export function readOptions(input: Record<string, unknown>): ReadOptions {
  if (input.allow_large !== undefined && typeof input.allow_large !== 'boolean') throw new Error('allow_large must be a boolean');
  // null counts as absent for both, as for the built-in Read.
  const offset = input.offset ?? 1, rawLimit = input.limit ?? undefined;
  if (!Number.isSafeInteger(offset) || (offset as number) < 1 || (rawLimit !== undefined && (!Number.isSafeInteger(rawLimit) || (rawLimit as number) < 1))) {
    throw new Error('offset and limit must be positive one-based integers');
  }
  const allowLarge = input.allow_large === true;
  const limit = rawLimit !== undefined ? rawLimit as number : allowLarge ? null : DEFAULT_READ_LINES;
  return { offset: offset as number, limit, allowLarge, budget: allowLarge ? LARGE_READ_BYTES : READ_BYTES };
}

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).length;

/** The window Read delivers: whole lines only, cut by the line limit or the byte budget. */
export function readWindow(content: string, options: ReadOptions): ReadWindow {
  const { lines, terminal } = sourceLines(content);
  const totalLines = lines.length, start = options.offset;
  if (start > totalLines) return { start, end: start - 1, totalLines, lines: [], content: '', eof: true };
  const wanted = options.limit === null ? totalLines - start + 1 : Math.min(options.limit, totalLines - start + 1);
  const delivered: string[] = [];
  let used = METADATA_BYTES, cause: ReadWindow['cause'];
  for (let index = 0; index < wanted; index++) {
    const line = lines[start - 1 + index]!;
    const cost = bytes(`${start + index}\t${line}\n`);
    if (used + cost > options.budget) { cause = 'output byte limit'; break; }
    delivered.push(line); used += cost;
  }
  if (!delivered.length) {
    throw new Error(options.allowLarge
      ? `Line ${start} alone exceeds the 256 KiB Read limit; inspect it in an ADT client.`
      : `Line ${start} alone exceeds the 32 KiB Read limit. Retry with allow_large=true.`);
  }
  const end = start + delivered.length - 1, eof = end === totalLines;
  if (!cause && !eof) cause = 'line limit';
  return { start, end, totalLines, lines: delivered, content: delivered.join('\n') + (eof && terminal ? '\n' : ''), eof, cause };
}

/** Range, status and the exact Continue values, as context for the model. */
export function readMetadata(window: ReadWindow, options: ReadOptions): string {
  if (!window.lines.length) {
    return window.totalLines === 0 ? 'Lines: empty file' : `Lines: none (offset ${window.start} is beyond EOF; the file has ${window.totalLines} lines)`;
  }
  const status = window.eof ? (window.start === 1 ? 'complete file' : 'tail window; EOF') : `partial window (${window.cause}); more source follows`;
  let text = `Lines: ${window.start}-${window.end} of ${window.totalLines}\nStatus: ${status}`;
  if (!window.eof) {
    const delivered = window.end - window.start + 1;
    const limit = options.limit === null ? window.totalLines - window.end : Math.max(1, options.limit - delivered || options.limit);
    text += `\nContinue: offset=${window.end + 1}, limit=${limit}${options.allowLarge ? ', allow_large=true' : ''}`;
  }
  return text;
}
