// Glob on abap: paths: object names in the repository (or one package and its subpackages) through
// ADT's object search. Results are name shorthands abap:<NAME>.<TYPE> that Read, Grep and LSP take.
import { typeCode, type FoundObject } from './objects.ts';

// ADT's object search returns at most this many objects and has no paging.
export const GLOB_LIMIT = 50;

export type GlobQuery = { packages: string[]; adtPattern: string; objectType?: string; name: RegExp; type?: RegExp };

export const wildcard = (glob: string) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

/**
 * path abap: (whole system) or abap:<PACKAGE>; pattern <NAME>[.<TYPE>[.abap]] with * and ?, e.g.
 * cl_aff_*, *.intf, z*.clas.abap. A pattern may carry the scope itself: abap:<PACKAGE>/<NAME>.
 */
export function globQuery(input: Record<string, unknown>): GlobQuery {
  if (typeof input.pattern !== 'string' || !input.pattern.trim()) throw new Error('Glob requires a pattern');
  let pattern = input.pattern.trim();
  let scope = typeof input.path === 'string' && input.path.includes('abap:') ? input.path.slice(input.path.indexOf('abap:') + 5) : '';
  if (pattern.includes('abap:')) {
    pattern = pattern.slice(pattern.indexOf('abap:') + 5);
    const slash = pattern.lastIndexOf('/');
    if (slash >= 0) { scope = pattern.slice(0, slash); pattern = pattern.slice(slash + 1); }
  }
  scope = scope.replace(/[/*]+$/, '').replace(/^\/+/, '');
  pattern = pattern.replace(/^(?:\*\*\/)+/, '') || '*';
  if (scope.startsWith('repotree-v1') || /^flat\//.test(scope)) throw new Error('Glob on abap: takes path abap: (whole system) or abap:<PACKAGE>, not a repotree URI.');
  if (scope && !/^[A-Z0-9_/$]+$/i.test(scope)) throw new Error(`"${scope}" is not a package name. Glob path is abap: or abap:<PACKAGE> (subpackages included).`);
  const parts = pattern.split('.');
  if (parts.length > 1 && parts.at(-1)!.toLowerCase() === 'abap') parts.pop();
  if (parts.length > 2 || parts.some(part => !part)) {
    throw new Error('Glob on abap: matches objects: pattern <NAME>[.<TYPE>] with * and ?, e.g. cl_aff_* or *.intf. For a class include, Read abap:<name>.clas.testclasses.abap (or definitions, implementations, macros, localtypes).');
  }
  const [name, type] = parts as [string, string | undefined];
  const literal = type && !/[*?]/.test(type) ? type.toUpperCase() : undefined;
  return {
    packages: scope ? [scope.toUpperCase()] : [],
    adtPattern: name.toUpperCase().replace(/\?/g, '*'),
    ...(literal ? { objectType: literal } : {}),
    name: wildcard(name),
    ...(type && type !== '*' ? { type: wildcard(type) } : {}),
  };
}

/** Glob's result shape: the matching objects as abap:<NAME>.<TYPE>, sorted, truncated when ADT hit its limit. */
export function globResult(found: FoundObject[], query: GlobQuery, durationMs: number) {
  const filenames = new Set<string>();
  for (const row of found) {
    const type = typeCode(row.type);
    // API release state rows (APIS) describe another object.
    if (type === 'APIS' || !query.name.test(row.name) || (query.type && !query.type.test(type))) continue;
    filenames.add(`abap:${row.name}.${type}`);
  }
  const sorted = [...filenames].sort();
  const truncated = found.length >= GLOB_LIMIT;
  // totalMatches is a floor when ADT's limit cut the search: countIsComplete says which.
  return { filenames: sorted, numFiles: sorted.length, truncated, durationMs, totalMatches: sorted.length, countIsComplete: !truncated };
}

/**
 * Where Glob looked. ADT's search covers subpackages but names no package per object, so a scoped Glob says
 * which packages that took in (from a DEVC search in the same scope), or that the package has none.
 */
export function globScopeNote(scope: string | undefined, packages: FoundObject[] | undefined): { where: string; hint?: string } {
  if (!scope) return { where: 'in the whole system' };
  if (!packages) return { where: `in package ${scope} and its subpackages (they could not be listed)` };
  const names = [...new Set(packages.filter(row => row.type.toUpperCase().startsWith('DEVC')).map(row => row.name.toUpperCase()))]
    .filter(name => name !== scope).sort();
  if (!names.length) return { where: `in package ${scope} only (it has no subpackages)` };
  const more = packages.length >= GLOB_LIMIT ? ', and more' : '';
  return {
    where: `in package ${scope} and its subpackages ${names.join(', ')}${more}`,
    hint: `An entry may come from any of these packages, not necessarily ${scope}; a Read reports the object's package in its URI.`,
  };
}
