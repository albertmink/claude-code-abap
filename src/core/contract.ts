// The ADT build the mod is written against, and the adt-dev tools it calls with what each one serves.
// Checked by tool name: /abap-status lists what is missing, a line under the logo and the abapSession block say so.

export const ADT_CONTRACT = {
  release: 'ADT 1.2.1',
  /** The VS Code extension's version: the sidecar prefers this install of sapse.adt-vscode for its adt-ls. */
  extensionVersion: '1.2.1',
  serverVersion: '3.62.1',
  url: 'https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode',
} as const;

/**
 * Each adt-dev tool the mod calls, and what stops working without it. test/contract.spec.ts keeps it equal to src/.
 * Grep across objects (path abap:) and LSP go to the sidecar's adt-ls instead: adtLs/repository/sourceSearch, textDocument/*.
 */
export const REQUIRED_ADT_TOOLS: Readonly<Record<string, string>> = {
  abap_destination_list: 'destinations (/abap-destination, binding by system ID)',
  abap_object_get_file_uri: 'abap:<NAME> paths',
  abap_object_read_file: 'Read, Grep, Edit, Write, @abap: mentions',
  abap_object_list_file_uris: 'class outlines with includes, Grep on function groups',
  abap_object_get_document_symbols: 'LSP documentSymbol, outlines',
  abap_object_edit_file: 'Edit, Write',
  abap_object_check: 'the syntax check after Edit and Write',
  abap_object_validate_creation: 'Write of a new object',
  abap_object_create: 'Write of a new object',
  abap_transport_get_request: 'Write into a recorded package',
  abap_transport_create_request: 'mcp__abap__transport creating a request',
  abap_repository_search_object: 'Glob, mcp__abap__search, @abap: typeahead',
};

// denied: not in the session's tools because a deny rule hides them from the model; the mod's own calls still reach them.
// Not connected: reason is $.mcp.connect's word ('unlisted': no server by that name, the usual misnaming), and
// candidates the servers that offer ADT tools under another name.
export type ContractCheck =
  | { connected: false; message: string; reason?: string; candidates?: readonly string[] }
  | { connected: true; missing: string[]; denied?: string[] };

/** The required tools not among the server's: tool names without their mcp__<server>__ prefix. */
export function missingTools(offered: Iterable<string>): string[] {
  const have = new Set(offered);
  return Object.keys(REQUIRED_ADT_TOOLS).filter(tool => !have.has(tool));
}

const target = `${ADT_CONTRACT.release} (ADT MCP Server ${ADT_CONTRACT.serverVersion})`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Whether a deny rule names the tool (`mcp__<server>__<tool>`) or the whole server (`mcp__<server>`, `mcp__<server>__*`). */
export function deniedBy(rules: readonly string[], prefix: string, tool: string): boolean {
  const server = prefix.replace(/__$/, '');
  return rules.some(rule => rule === `${prefix}${tool}` || rule === server || rule === `${prefix}*`);
}

/** The /abap-status section: every required tool there, or the missing ones with what breaks and where to get the build. */
export function contractStatus(server: string, check: ContractCheck): string {
  const head = `ADT contract: targets ${target}`;
  if (!check.connected) return `${head}\n  ✗ ${serverProblem(server, check)}`;
  const total = Object.keys(REQUIRED_ADT_TOOLS).length;
  const denied = check.denied?.length
    ? [`  Hidden from the model by a deny rule, still called by the mod: ${check.denied.join(', ')}`] : [];
  if (!check.missing.length) return [head, `  ✓ ${server} offers all ${total} tools the mod calls`, ...denied].join('\n');
  return [
    head,
    `  ✗ ${server} lacks ${plural(check.missing.length, 'tool')} of the ${total} the mod calls:`,
    ...check.missing.map(tool => `    ${tool}: ${REQUIRED_ADT_TOOLS[tool]}`),
    ...denied,
    `  Install ${ADT_CONTRACT.release}: ${ADT_CONTRACT.url}`,
  ].join('\n');
}

/** The dim line under the logo, only when tools are missing. */
export function contractNotice(server: string, missing: readonly string[]): string {
  return `abap: ${server} lacks ${plural(missing.length, 'tool')} the mod needs (targets ${ADT_CONTRACT.release}) · /abap-status`;
}

/** The model's line in the abapSession block, only when tools are missing. */
export function contractLine(server: string, missing: readonly string[]): string {
  const affected = [...new Set(missing.map(tool => REQUIRED_ADT_TOOLS[tool]))].join('; ');
  return `${server} lacks ${missing.join(', ')}, which the mod (written for ${target}) calls. Not working: ${affected}. Tell the user once; /abap-status has the details.`;
}

// Claude Code's tool-name spelling of an MCP server name: anything outside [A-Za-z0-9_-] becomes _.
export const mcpToolName = (server: string, tool: string) => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${tool}`;

/** Where the user names the ADT MCP server: the plugin's adtServer option. */
export const SERVER_OPTION = '/config → abap → ADT MCP server';

/**
 * The servers whose tools look like an ADT MCP server's (they offer abap_destination_list), from the session's tool
 * names. In their tool-name spelling, which $.mcp.call and so the adtServer option accept too.
 */
export function adtCandidates(toolNames: Iterable<string>): string[] {
  const found = new Set<string>();
  for (const name of toolNames) {
    const match = /^mcp__(.+)__abap_destination_list$/.exec(name);
    if (match) found.add(match[1]!);
  }
  return [...found].sort();
}

const candidateText = (candidates: readonly string[] | undefined) => candidates?.length
  ? `Servers that offer ADT tools: ${candidates.join(', ')}.`
  : 'No connected server offers ADT tools: add the ADT MCP server of ADT for VS Code to .mcp.json (any name) and check /mcp.';

/** For the person: why the ADT MCP server can't be reached and what to set. */
export function serverProblem(server: string, check: { message: string; reason?: string; candidates?: readonly string[] }): string {
  if (check.reason === 'unlisted') return `No MCP server named "${server}" in this session. Set your ADT MCP server's name, as /mcp lists it, in ${SERVER_OPTION}. ${candidateText(check.candidates)}`;
  return `${server} not connected: ${check.message} Check /mcp.`;
}

/** The dim line under the logo when the configured server is not in the session at all. */
export function serverNotice(server: string, candidates?: readonly string[]): string {
  const found = candidates?.length ? ` (found: ${candidates.join(', ')})` : '';
  return `abap: no MCP server "${server}"${found} · set ${SERVER_OPTION} · /abap-status`;
}

/** The model's line in the abapSession block when the configured server is not in the session. */
export function serverLine(server: string, candidates?: readonly string[]): string {
  const found = candidates?.length ? ` Servers that offer ADT tools: ${candidates.join(', ')}.` : '';
  return `The ADT MCP server "${server}" is not in this session, so abap: paths fail.${found} Tell the user once to set its name in ${SERVER_OPTION}; never call another server's abap_ tools instead.`;
}
