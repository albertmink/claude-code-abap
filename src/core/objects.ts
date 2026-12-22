// Repository object lists from abap_repository_search_object, and the message for an ambiguous name.

export type FoundObject = { name: string; type: string; typeName?: string; description: string };

// Object types whose name shorthand never yields a source file to Read.
const NOT_SOURCE = new Set(['DEVC']);

/**
 * Rows of the search result: a markdown table (Name | Type | Description) followed by a legend such as
 * "DEVC/K: Package, FUGR/F: Function Group", or an already structured list.
 */
export function parseObjectList(value: unknown): FoundObject[] {
  if (Array.isArray(value)) {
    return value.filter(row => row && typeof row.name === 'string' && typeof row.type === 'string')
      .map(row => ({ name: row.name, type: row.type, description: String(row.description ?? '') }));
  }
  if (value && typeof value === 'object') {
    const list = Object.values(value).find(Array.isArray);
    return list ? parseObjectList(list) : [];
  }
  if (typeof value !== 'string') return [];
  const legend = new Map<string, string>();
  for (const [, code, name] of value.matchAll(/([A-Z0-9]{4}\/[A-Z0-9]+): ([^,\n]+)/g)) legend.set(code!, name!.trim());
  const rows: FoundObject[] = [];
  for (const line of value.split('\n')) {
    const cells = /^\|(.*)\|\s*$/.exec(line)?.[1]?.split('|').map(cell => cell.trim());
    if (!cells || cells.length < 2 || cells[0] === 'Name' || /^-+$/.test(cells[0]!)) continue;
    rows.push({ name: cells[0]!, type: cells[1]!, typeName: legend.get(cells[1]!), description: cells[2] ?? '' });
  }
  return rows;
}

/** The type code of an object search row: FUGR/FF (a function module) is FUNC, as abap:<NAME>.FUNC resolves it. */
export function typeCode(type: string): string {
  const code = type.toUpperCase();
  return code === 'FUGR/FF' ? 'FUNC' : code.split('/')[0]!;
}

/** "SEOK matches several objects: SEOK.TYPE (Type Group), …; use abap:SEOK.FUGR", or undefined without candidates. */
export function ambiguousNameMessage(name: string, found: FoundObject[]): string | undefined {
  const seen = new Set<string>();
  const candidates = found
    // API release state rows (APIS) describe another object; the name column then holds "NAME   TYPE".
    .filter(row => row.name.toUpperCase() === name.toUpperCase() && !row.type.startsWith('APIS'))
    .map(row => ({ ...row, code: typeCode(row.type) }))
    .filter(row => !seen.has(row.code) && seen.add(row.code));
  if (!candidates.length) return undefined;
  const listed = candidates.map(row => {
    const label = [row.typeName, NOT_SOURCE.has(row.code) ? 'not a readable source' : undefined].filter(Boolean).join('; ');
    return `${name}.${row.code}${label ? ` (${label})` : ''}`;
  });
  const readable = candidates.filter(row => !NOT_SOURCE.has(row.code));
  const advice = readable.length ? ` Use ${readable.map(row => `abap:${name}.${row.code}`).join(' or ')}.` : '';
  return `${name} matches several objects: ${listed.join(', ')}.${advice}`;
}
