// The structured patch Claude's Edit result carries: one hunk around the changed lines.
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };

export function structuredPatch(before: string, after: string, context = 3): Hunk[] {
  if (before === after) return [];
  const a = before.split('\n'), b = after.split('\n');
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const start = Math.max(0, prefix - context);
  const tail = Math.min(suffix, context);
  const oldEnd = a.length - suffix + tail, newEnd = b.length - suffix + tail;
  return [{
    oldStart: start + 1, oldLines: oldEnd - start, newStart: start + 1, newLines: newEnd - start,
    lines: [
      ...a.slice(start, prefix).map(line => ` ${line}`),
      ...a.slice(prefix, a.length - suffix).map(line => `-${line}`),
      ...b.slice(prefix, b.length - suffix).map(line => `+${line}`),
      ...a.slice(a.length - suffix, oldEnd).map(line => ` ${line}`),
    ],
  }];
}
