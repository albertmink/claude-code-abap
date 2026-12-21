// SAP source access through the session's own adt-dev MCP connection ($.mcp.call).
// Functions here take `$` and are declared with `function`, as the mod validator requires.
import type { EngineInterface } from 'claude-code';
import { contentText, isRecord } from '../core/json.ts';
import { fileUri, type ObjectIdentifier } from '../core/uri.ts';
import { parseObjectList, ambiguousNameMessage, type FoundObject } from '../core/objects.ts';
import type { AdtSymbol, SymbolFilter } from '../core/lsp-format.ts';

// writeTransportable: Write may create objects outside local packages ($TMP, $…).
export type Config = { destination: string; adtServer: string; transportNumber?: string; writeTransportable?: boolean; adtLsBinary?: string; sncLib?: string };

const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const PAGE_LINES = 2000;
// More lines than any object within MAX_SOURCE_BYTES has: asks ADT for the whole file in one call.
const WHOLE_FILE_LINES = 1_000_000;

/** One adt-dev tool call; returns the structured result (or parsed text) and throws on isError. */
export async function adt($: EngineInterface, config: Config, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const response = await $.mcp.call(config.adtServer, tool, { destination: config.destination, ...args });
  let text = contentText(response.content);
  if (response.isError) throw new Error(text || `${tool} failed`);
  // Claude Code persists large MCP results to a file and passes only a notice (no structuredContent), either
  // "<persisted-output>… Full output saved to: <path>" or "Error: result (… characters) exceeds maximum allowed
  // tokens. Output has been saved to <path>." (the sentence's period is not part of the path).
  const saved = /^(?:<persisted-output>[\s\S]*?Full output saved to:|Error: result \([\d,]+ characters\) exceeds maximum allowed tokens\. Output has been saved to) (\S+?)\.?(?=\s|$)/.exec(text)?.[1];
  if (saved) text = await $.fs.read(saved);
  if (response.structuredContent !== undefined) return response.structuredContent;
  try { return JSON.parse(text); } catch { return text; }
}

/** Canonical file URI(s) for a by-name identifier. */
export async function fileUris($: EngineInterface, config: Config, identifier: ObjectIdentifier): Promise<string[]> {
  let response: unknown;
  try { response = await adt($, config, 'abap_object_get_file_uri', { objectIdentifiers: [identifier] }); }
  catch (error) {
    if ('objectName' in identifier && /more than one object/i.test((error as Error).message)) {
      const message = await ambiguousName($, config, identifier.objectName).catch(() => undefined);
      if (message) throw new Error(message);
    }
    throw error;
  }
  const uris = isRecord(response) && isRecord(response.objects) ? response.objects.uris : undefined;
  if (!Array.isArray(uris) || !uris.length) throw new Error(`ADT found no file for ${JSON.stringify(identifier)}. Use mcp__abap__search to find the exact name and type.`);
  return uris.map((uri: string) => fileUri(uri, config.destination));
}

/** The candidates for a name that matched several objects, as a message naming the typed shorthands. */
async function ambiguousName($: EngineInterface, config: Config, name: string): Promise<string | undefined> {
  const found = await adt($, config, 'abap_repository_search_object', { pattern: name, maximumResults: 50 });
  return ambiguousNameMessage(name, parseObjectList(found));
}

/** The canonical URI of exactly one file. */
export async function resolveOne($: EngineInterface, config: Config, identifier: ObjectIdentifier): Promise<string> {
  const uris = await fileUris($, config, identifier);
  if (uris.length !== 1) throw new Error(`${JSON.stringify(identifier)} has several files: ${uris.join(', ')}. Use one of these URIs.`);
  return uris[0]!;
}

/**
 * The complete source of one file: saved (INACTIVE) by default. One call asks for the whole file; an object over
 * ADT's cap (about 1 MB per response, RANGE_TOO_LARGE) is paged instead, halving a page that is still too large.
 */
export async function fullSource($: EngineInterface, config: Config, uri: string, version: 'INACTIVE' | 'ACTIVE' = 'INACTIVE'): Promise<string> {
  let offset = 1, limit = WHOLE_FILE_LINES, content = '', total: number | undefined;
  for (;;) {
    let page: unknown;
    try {
      page = await adt($, config, 'abap_object_read_file', { objectIdentifier: { uri }, version, offset, limit });
    } catch (error) {
      if (!/RANGE_TOO_LARGE/.test((error as Error).message) || limit <= 1) throw error;
      limit = limit === WHOLE_FILE_LINES ? PAGE_LINES : Math.max(1, Math.floor(limit / 2));
      continue;
    }
    if (!isRecord(page) || typeof page.content !== 'string' || typeof page.totalLines !== 'number' || !Number.isSafeInteger(page.totalLines)) {
      throw new Error(`abap_object_read_file returned no structured content (content, totalLines); got ${JSON.stringify(page).slice(0, 400)}`);
    }
    if (total !== undefined && page.totalLines !== total) throw new Error('The object changed while it was being read. Try again.');
    total = page.totalLines;
    // ADT pages are joined without the separator between consecutive windows.
    content += (offset > 1 ? '\n' : '') + page.content;
    if (content.length > MAX_SOURCE_BYTES) throw new Error('The object exceeds the 8 MiB source limit.');
    if (!page.truncated) return content;
    const next = isRecord(page.continuation) ? page.continuation.nextOffset : undefined;
    if (typeof next !== 'number' || !Number.isSafeInteger(next) || next <= offset) throw new Error('ADT returned an invalid paging continuation.');
    offset = next;
  }
}

/** Save one replacement through ADT (inactive version; never activates). */
export async function saveEdit($: EngineInterface, config: Config, uri: string, oldString: string, newString: string, replaceAll: boolean): Promise<void> {
  await adt($, config, 'abap_object_edit_file', {
    objectIdentifier: { uri }, oldString, newString, replaceAll,
    ...(config.transportNumber ? { transportNumber: config.transportNumber } : {}),
  });
}

/** Syntax check of the saved object, as text. */
export async function check($: EngineInterface, config: Config, uri: string): Promise<string> {
  // ADT 1.2.1 has no allMessages: the server picks which messages it returns.
  const result = await adt($, config, 'abap_object_check', { objectIdentifiers: [{ uri }] });
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2);
}

/** maximumResults for the object search: 20 by default, clamped to adt-dev's 1..50. */
export function searchLimit(value: unknown): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 20;
  return Math.min(50, Math.max(1, number));
}

export async function searchObjects($: EngineInterface, config: Config, input: Record<string, unknown>): Promise<string> {
  if (typeof input.pattern !== 'string' || !input.pattern.trim()) throw new Error('search needs an object name pattern, such as ZCL_SALES*');
  const result = await adt($, config, 'abap_repository_search_object', {
    pattern: input.pattern.trim(), maximumResults: searchLimit(input.maximumResults),
    ...(input.objectTypes ? { objectTypes: input.objectTypes } : {}),
    ...(input.packages ? { packages: input.packages } : {}),
  });
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2);
}

/** Objects by name pattern (at most 50, ADT's limit), parsed into rows. */
export async function listObjects($: EngineInterface, config: Config, pattern: string, objectTypes: string[], packages: string[]): Promise<FoundObject[]> {
  const result = await adt($, config, 'abap_repository_search_object', {
    pattern, maximumResults: 50,
    ...(objectTypes.length ? { objectTypes } : {}),
    ...(packages.length ? { packages } : {}),
  });
  return parseObjectList(result);
}

/** The AFF file name ADT 1.2.1's get_document_symbols takes (affName): the URI's last segment, decoded. */
export function affNameOf(uri: string): string {
  const last = uri.split(/[?#]/)[0]!.split('/').pop() ?? '';
  try { return decodeURIComponent(last); } catch { return last; }
}

export async function documentSymbols($: EngineInterface, config: Config, uri: string, filter?: SymbolFilter): Promise<AdtSymbol[]> {
  const result = await adt($, config, 'abap_object_get_document_symbols', { affName: affNameOf(uri), version: 'INACTIVE', ...filter });
  if (!isRecord(result) || !Array.isArray(result.symbols)) throw new Error('abap_object_get_document_symbols returned no symbols list.');
  // Each symbol is checked where it is formatted (lsp-format.ts).
  return result.symbols as AdtSymbol[];
}

/**
 * Every AFF file of the object a file URI belongs to (sources, .json, .properties), as canonical URIs, through
 * abap_object_list_file_uris. A function group lists its main program, function modules and includes.
 */
export async function objectFiles($: EngineInterface, config: Config, uri: string): Promise<string[]> {
  const result = await adt($, config, 'abap_object_list_file_uris', { objectIdentifier: { uri } });
  const uris = isRecord(result) && isRecord(result.files) ? result.files.uris : undefined;
  if (!Array.isArray(uris)) throw new Error(`abap_object_list_file_uris returned no file list; got ${JSON.stringify(result).slice(0, 300)}`);
  return uris.filter((file): file is string => typeof file === 'string').map(file => fileUri(file, config.destination));
}

// A class's source includes in reading order; others the AFF file list names follow.
const CLASS_INCLUDES = ['definitions', 'localtypes', 'implementations', 'macros', 'testclasses'];

/** The source include files of a class (not its main file), from its file list; empty includes are listed too. */
export async function classIncludes($: EngineInterface, config: Config, uri: string): Promise<string[]> {
  const include = (file: string) => /\.clas\.([a-z_]+)\.abap$/i.exec(file)?.[1]?.toLowerCase();
  return (await objectFiles($, config, uri)).filter(file => include(file) !== undefined)
    .sort((a, b) => rank(include(a)!) - rank(include(b)!));
}
const rank = (include: string) => { const index = CLASS_INCLUDES.indexOf(include); return index < 0 ? CLASS_INCLUDES.length : index; };
