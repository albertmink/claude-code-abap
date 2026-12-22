// Choosing the session's ADT destination: what adt-dev lists, and what a canonical URI carries.

export type Destination = { id: string; system?: string; loggedIn: boolean };

/** A destination ID is one path segment: no slash, query, fragment or whitespace. */
export function isDestinationId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/[\/\\?#\s]/.test(value);
}

/** The destination of a canonical abap:/repotree-v1/<destination>/… (or abap:/flat/…) URI, if the path is one. */
export function destinationOfUri(path: unknown): string | undefined {
  if (typeof path !== 'string') return undefined;
  const match = /^abap:\/(?:repotree-v1|flat)\/([^/?#]+)\//.exec(path.trim());
  if (!match) return undefined;
  try { const id = decodeURIComponent(match[1]!); return isDestinationId(id) ? id : undefined; }
  catch { return undefined; }
}

/** The system ID a destination ID starts with (A4H_000_USER_EN, or a bare SBX), if it has one. */
const systemOfId = (id: string) => /^([A-Z0-9]{3})(?:_|$)/i.exec(id)?.[1]?.toUpperCase();

/** A listed ID alone: adt-dev lists only logged-on destinations that way. */
const bareDestination = (id: string): Destination => ({ id, system: systemOfId(id), loggedIn: true });

/**
 * adt-dev's abap_destination_list result: structured rows when the server sends them, its
 * Markdown table (| Destination ID | … | Is Logged In |), or a bare list of logged-on IDs,
 * as an array or as text ([A4H_000_USER_EN, SBX]).
 */
export function parseDestinationList(result: unknown): Destination[] {
  if (Array.isArray(result)) {
    return result.flatMap((row): Destination[] => {
      if (typeof row === 'string') return isDestinationId(row.trim()) ? [bareDestination(row.trim())] : [];
      if (!(row && typeof row === 'object')) return [];
      const rowObj = row as Record<string, unknown>;
      const id = rowObj.destinationId ?? rowObj.id ?? rowObj.destination;
      const system = typeof (rowObj.systemId ?? rowObj.system) === 'string' ? (rowObj.systemId ?? rowObj.system) : undefined;
      return isDestinationId(id) ? [{ id: id as string, system: system as string | undefined, loggedIn: rowObj.isLoggedIn === true || rowObj.loggedIn === true }] : [];
    });
  }
  if (result && typeof result === 'object') {
    const rows = (result as Record<string, unknown>).destinations;
    return Array.isArray(rows) ? parseDestinationList(rows) : [];
  }
  if (typeof result !== 'string') return [];
  const list = /^\s*\[([^\]]*)\]\s*$/.exec(result);
  if (list) {
    const ids = list[1]!.split(',').map(cell => cell.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    return ids.every(isDestinationId) ? ids.map(bareDestination) : [];
  }
  const rows = result.split('\n').map(line => line.trim()).filter(line => line.startsWith('|'))
    .map(line => line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map(cell => cell.trim()));
  const header = rows[0]?.map(cell => cell.toLowerCase()) ?? [];
  const idColumn = header.findIndex(cell => cell.includes('destination'));
  const systemColumn = header.findIndex(cell => cell.includes('system'));
  const loggedInColumn = header.findIndex(cell => cell.includes('logged in') && !cell.includes('user'));
  if (idColumn < 0) return [];
  return rows.slice(1).filter(cells => !cells.every(cell => /^:?-+:?$/.test(cell)))
    .flatMap(cells => isDestinationId(cells[idColumn]) ? [{ id: cells[idColumn]!, system: systemColumn >= 0 ? cells[systemColumn] || undefined : undefined, loggedIn: /^yes$/i.test(cells[loggedInColumn] ?? '') }] : []);
}

/**
 * The destination a name stands for: an exact destination ID, or a system ID (A4H) resolving to
 * that system's destination, a logged-in one first. Unlisted names pass when nothing is listed.
 */
export function resolveDestination(wanted: string, known: Destination[]): Destination | undefined {
  const name = wanted.trim().toUpperCase();
  if (!name) return undefined;
  if (!known.length) return isDestinationId(wanted.trim()) ? { id: wanted.trim(), loggedIn: false } : undefined;
  const exact = known.find(d => d.id.toUpperCase() === name);
  if (exact) return exact;
  const ofSystem = known.filter(d => d.system?.toUpperCase() === name);
  return ofSystem.find(d => d.loggedIn) ?? ofSystem[0];
}

/** The offered names (destination or system IDs), resolved and without duplicates, in their order. */
export function offeredDestinations(names: string[], known: Destination[]): Destination[] {
  const offered: Destination[] = [];
  for (const name of names) {
    const found = known.length ? resolveDestination(name, known) : undefined;
    if (found && !offered.some(d => d.id === found.id)) offered.push(found);
  }
  return offered;
}

/** A comma- or space-separated list option. */
export const splitList = (value: string | undefined) => (value ?? '').split(/[\s,;]+/).filter(Boolean);

/**
 * The destinations a typed prefix may complete to, case-insensitively by destination or system ID:
 * offered ones first (in their order), then logged-in ones, then the rest.
 */
export function completeDestination(prefix: string, known: Destination[], offered: Destination[]): Destination[] {
  const p = prefix.trim().toUpperCase();
  const rank = (d: Destination) => {
    const at = offered.findIndex(o => o.id === d.id);
    return at >= 0 ? at : offered.length + (d.loggedIn ? 0 : 1);
  };
  return known.filter(d => d.id.toUpperCase().startsWith(p) || d.system?.toUpperCase().startsWith(p))
    .map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map(({ d }) => d);
}
