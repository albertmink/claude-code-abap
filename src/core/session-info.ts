// What the model is told about the session's ABAP side, the way Claude Code tells it the git status: the bound
// destination, the transport for Edit, and objects saved in this session but not yet activated.
import { mcpToolName } from './contract.ts';

/** An object as activation sees it: NAME.TYPE when the type is known, else NAME (includes collapse into their object). */
export function objectKey(identifier: { uri?: string; objectName?: string; objectType?: string; affFileName?: string }): string | undefined {
  if (identifier.objectName) return [identifier.objectName.toUpperCase(), identifier.objectType?.toUpperCase()].filter(Boolean).join('.');
  const file = identifier.affFileName ?? identifier.uri?.split(/[?#]/)[0]!.split('/').at(-1);
  if (!file) return undefined;
  let name: string;
  try { name = decodeURIComponent(file); } catch { name = file; }
  // AFF spells namespaces as (bobf)cl_foo.
  const parts = name.replace(/^\(([^)]+)\)/, '/$1/').split('.');
  if (parts.length >= 2 && /^[a-z0-9]{4}$/i.test(parts[1]!)) return `${parts[0]!.toUpperCase()}.${parts[1]!.toUpperCase()}`;
  // An ADT path such as /sap/bc/adt/oo/classes/zcl_foo names the object without its type.
  return parts.length === 1 && /^[A-Z0-9_/$]+$/i.test(parts[0]!) ? parts[0]!.toUpperCase() : undefined;
}

/** Whether an activated identifier covers a saved object: same name, and the same type when both name one. */
export function covers(activated: string, saved: string): boolean {
  const [aName, aType] = activated.split('.'), [sName, sType] = saved.split('.');
  return aName === sName && (!aType || !sType || aType === sType);
}

export type AbapState = {
  destination?: { id: string; loggedIn?: boolean };
  transportNumber?: string;
  inactive: readonly string[];
  offered?: readonly string[];
  // The ADT MCP server the mod uses (the adtServer option), named so the model finds its tools under any name.
  server?: string;
  // The model's line when that server is missing or lacks tools the mod calls (contract.ts).
  contract?: string;
};

/** SYS_CLIENT_USER_LANGUAGE, the destination ID's parts (a user name may hold underscores). */
export function destinationParts(id: string): { system: string; client: string; user: string; language: string } | undefined {
  const match = /^([A-Z0-9]{3})_(\d{3})_(.+)_([A-Z0-9]{1,2})$/i.exec(id);
  return match ? { system: match[1]!, client: match[2]!, user: match[3]!, language: match[4]! } : undefined;
}

const serverCalls = (server: string | undefined) => server
  ? `ADT MCP server calls (${server}, tools ${mcpToolName(server, '*')})` : 'ADT MCP server calls';

export function abapStateBlock(state: AbapState): string {
  const contract = state.contract ? [state.contract] : [];
  if (!state.destination) {
    const offer = state.offered?.length ? ` Offered: ${state.offered.join(', ')}.` : '';
    return [`ABAP destination: none bound.${offer} abap: paths are refused until the user names one; ask, never pick one yourself.`, ...contract].join('\n');
  }
  const { id, loggedIn } = state.destination, parts = destinationParts(id);
  const where = parts ? ` (system ${parts.system}, client ${parts.client}, user ${parts.user}, language ${parts.language})` : '';
  return [
    `ABAP destination: ${id}${where}${loggedIn === false ? ', not logged in' : ''}. abap: paths and ${serverCalls(state.server)} go there.`,
    `Transport request for Edit and Write: ${state.transportNumber || 'none configured'}.`,
    `Saved in this session, not activated: ${state.inactive.length ? state.inactive.join(', ') : 'none'}.`,
    ...contract,
  ].join('\n');
}
