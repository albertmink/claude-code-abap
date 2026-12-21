// Whether the connected ADT MCP server offers the tools the mod calls (core/contract.ts), by tool name.
// Read from the session's tool pool; a connected result is kept, so the logo and the abapSession block ask once.
import type { EngineInterface } from 'claude-code';
import { type ContractCheck, adtCandidates, deniedBy, missingTools, serverProblem } from '../core/contract.ts';
import { type ModState, adtServer, mcpToolName } from './state.ts';

export async function checkContract($: EngineInterface, state: ModState): Promise<ContractCheck> {
  const server = adtServer(state);
  const connection = await $.mcp.connect(server);
  if (!connection.isConnected) {
    const candidates = connection.reason === 'unlisted' ? adtCandidates((await $.tool.list()).map(tool => tool.name)) : undefined;
    return { connected: false, message: connection.message, reason: connection.reason, ...(candidates ? { candidates } : {}) };
  }
  const prefix = mcpToolName(server, '');
  const offered = (await $.tool.list()).map(tool => tool.name).filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
  const absent = missingTools(offered);
  if (!absent.length) return { connected: true, missing: [] };
  // A deny rule takes a tool out of the list, not out of the mod's reach: those are not missing.
  const rules = await denyRules($);
  const denied = absent.filter(tool => deniedBy(rules, prefix, tool));
  return { connected: true, missing: absent.filter(tool => !denied.includes(tool)), ...(denied.length ? { denied } : {}) };
}

async function denyRules($: EngineInterface): Promise<string[]> {
  try {
    const { value } = await $.state.get({ plugin: 'engine', key: 'rules' });
    return (value?.rules ?? []).filter(rule => rule.behavior === 'deny').map(rule => rule.rule);
  } catch { return []; }
}

/**
 * The check once the ADT MCP server is connected, kept. Or, not kept, the check that says no server of the configured
 * name is in the session (unlisted: a name that /mcp doesn't list, which waiting won't fix). Undefined while it is
 * still connecting, signing in or failing, and when the check fails: /abap-status says why.
 */
export async function knownContract($: EngineInterface, state: ModState): Promise<ContractCheck | undefined> {
  if (state.contract) return state.contract;
  const check = await checkContract($, state).catch(() => undefined);
  if (!check?.connected) return check?.reason === 'unlisted' ? check : undefined;
  state.contract = check;
  // Known only now: the logo drawn before it gains its line (render.ts).
  if (check.missing.length) $.ui.invalidate('ui.render');
  return check;
}

/** Why the ADT MCP server can't be reached, for an error the person reads; undefined when it is connected. */
export async function unreachable($: EngineInterface, state: ModState): Promise<string | undefined> {
  const check = await checkContract($, state).catch(() => undefined);
  return check && !check.connected ? serverProblem(adtServer(state), check) : undefined;
}
