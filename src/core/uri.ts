// abap: path handling: canonical abap:/repotree-v1/<destination>/… URIs and name shorthands.

// Class includes use ABAP file format (AFF) names only, as ADT's ClasAffFileNameMapper does.
const CLASS_INCLUDES = ['testclasses', 'definitions', 'implementations', 'macros', 'localtypes'];

export type ObjectIdentifier = { uri: string } | { objectName: string; objectType?: string } | { affFileName: string };

function affClassInclude(name: string): string {
  const include = /\.clas\.([^./]+)\.abap$/i.exec(name)?.[1];
  if (include && !CLASS_INCLUDES.includes(include.toLowerCase())) {
    throw new Error(`Unknown class include "${include}". ABAP file format class includes are .clas.abap and .clas.<${CLASS_INCLUDES.join('|')}>.abap.`);
  }
  return name;
}

/**
 * Function group files use AFF names: <group>.fugr.<function module>.func.abap for a function module,
 * <group>.fugr.<include>.reps.abap for an include. Rejects the common abap:SEOK.FUGR.<module> spelling
 * with the exact name to use.
 */
function functionGroupFile(value: string, parts: string[]): string {
  if (parts[1]?.toLowerCase() !== 'fugr' || /\.(?:func|reps)\.abap$|\.(?:json|xml)$/i.test(value)) return value;
  const member = parts.slice(2).filter(part => part.toLowerCase() !== 'abap' && part.toLowerCase() !== 'func').join('.');
  const suggestion = `${parts[0]}.fugr.${member}.func.abap`.toLowerCase();
  throw new Error(`Function modules are named <function group>.fugr.<function module>.func.abap (includes: .reps.abap). Use abap:${suggestion}.`);
}

/** True when a tool path addresses a remote object (Claude may prefix the working directory). */
export function isRemotePath(value: unknown): value is string {
  return typeof value === 'string' && value.includes('abap:');
}

// adt-ls repository representations a canonical URI may use: the package tree, or flat (destination/file).
// ADT resolves either by its last segment, the AFF file name; flat is what a standalone adt-dev implies.
const REPRESENTATIONS = ['repotree-v1', 'flat'];

/** Canonical file URI for this session's destination, or an error explaining the expected form. */
export function remoteUri(input: string, destination: string): string {
  const index = input.indexOf('abap:/');
  if (index < 0) throw new Error('Use an abap:/repotree-v1/... URI');
  // Accept the common copied spelling abap://repotree-v1/, use the canonical form internally.
  const value = input.slice(index).replace(/^abap:\/\/(repotree-v1|flat)\//, 'abap:/$1/');
  const uri = new URL(value);
  const segments = uri.pathname.split('/');
  if (uri.protocol !== 'abap:' || uri.host || !REPRESENTATIONS.includes(segments[1]!) || decodeURIComponent(segments[2] ?? '') !== destination || uri.search || uri.hash) {
    throw new Error(`Expected abap:/repotree-v1/${destination}/... without a query or fragment`);
  }
  if (!segments.at(-1)?.includes('.')) {
    throw new Error('Expected an ABAP file URI, not a repository folder. Read abap:<OBJECT_NAME> to get the file URI; never construct repotree paths.');
  }
  affClassInclude(uri.pathname);
  return uri.href;
}

/**
 * Canonical URI for what abap_object_get_file_uri returned. adt-dev renders abap:/repotree-v1/… only in a VS Code
 * (VFS) session; a standalone server falls back to the bare AFF file name (seuj.fugr.rs_testdata_get.func.abap),
 * which becomes abap:/flat/<destination>/<file>, a URI both ADT and adt-ls accept.
 */
export function fileUri(returned: string, destination: string): string {
  const flat = /^flat:\/+([^/?#]+)\/([^/?#]+)$/.exec(returned);
  if (flat) return remoteUri(`abap:/flat/${flat[1]}/${flat[2]}`, destination);
  if (/^[^/\\:?#\s]+\.[^/\\:?#\s]+$/.test(returned)) {
    return remoteUri(`abap:/flat/${encodeURIComponent(destination)}/${encodeURIComponent(returned)}`, destination);
  }
  return remoteUri(returned, destination);
}

/**
 * Name shorthand: abap:ZCL_FOO, abap:ZCL_FOO.CLAS, abap:/BOBF/CL_FOO or an AFF file name
 * (abap:zcl_foo.clas.testclasses.abap). Canonical abap:/repotree-v1/… and abap:/flat/… URIs return undefined.
 */
export function nameReference(input: string): ObjectIdentifier | undefined {
  const index = input.indexOf('abap:');
  if (index < 0) return undefined;
  const value = input.slice(index + 'abap:'.length).trim();
  if (/^\/{1,2}(?:repotree-v1|flat)(?:\/|$)/.test(value)) return undefined;
  if (!value || /[\s?*#]/.test(value)) throw new Error('abap:<OBJECT_NAME>[.<TYPE>] needs an exact object name without wildcards or spaces. Use mcp__abap__search for partial names.');
  const parts = value.split('.');
  if (parts.length >= 3) return { affFileName: affClassInclude(functionGroupFile(value, parts)) };
  if (parts.some(part => !part)) throw new Error('Expected abap:<OBJECT_NAME> or abap:<OBJECT_NAME>.<TYPE>, e.g. abap:ZCL_FOO.CLAS');
  return { objectName: parts[0]!.toUpperCase(), ...(parts[1] ? { objectType: parts[1].toUpperCase() } : {}) };
}

/** One-based tool coordinates to a zero-based LSP position. */
export function lspPosition(line: unknown, character: unknown): { line: number; character: number } {
  if (!Number.isInteger(line) || !Number.isInteger(character) || (line as number) < 1 || (character as number) < 1) {
    throw new Error('line and character must be positive, one-based integers');
  }
  return { line: (line as number) - 1, character: (character as number) - 1 };
}

/**
 * How a tool row names a remote file: abap:/repotree-v1/<dest>/…/zcl_foo.clas.testclasses.abap reads
 * abap:ZCL_FOO.clas.testclasses.abap, the object name uppercased as SAP spells it, the destination added only
 * when it isn't the session's. Anything else (a name shorthand, a package scope, a local path) is returned as is.
 */
export function displayName(path: string, boundDestination?: string): string {
  const index = path.indexOf('abap:/');
  const match = index < 0 ? null : /^abap:\/\/?(?:repotree-v1|flat)\/([^/?#]+)\/(?:[^?#]*\/)?([^/?#]+\.[^/?#]+)$/.exec(path.slice(index));
  if (!match) return path;
  let destination: string, file: string;
  try { destination = decodeURIComponent(match[1]!); file = decodeURIComponent(match[2]!); }
  catch { return path; }
  const dot = file.indexOf('.');
  const name = file.slice(0, dot).replace(/^\(([^)]+)\)/, '/$1/').toUpperCase();
  const shown = `abap:${name}${file.slice(dot)}`;
  return boundDestination && destination !== boundDestination ? `${shown} (${destination})` : shown;
}

/**
 * The function group a file URI is the main program of (<group>.fugr.sapl<group>.reps.abap, (ns)sapl<name> for
 * namespaces), as SAP writes the name (SEOK, /BOBF/BUF_DAC_GEN_UTILS); undefined for any other file.
 */
export function functionGroupOfMain(uri: string): string | undefined {
  const match = /([^/]+)\.fugr\.([^/]+)\.reps\.abap$/i.exec(decodeURIComponent(uri));
  if (!match) return undefined;
  const [, group, include] = match as unknown as [string, string, string];
  const main = /^\([^)]*\)/.test(group) ? group.replace(/^(\([^)]*\))/, '$1sapl') : `sapl${group}`;
  return include.toLowerCase() === main.toLowerCase() ? group.replace(/^\(([^)]*)\)/, '/$1/').toUpperCase() : undefined;
}
