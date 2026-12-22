// adt-dev's own tools next to the mod: the raw source tools are hidden, and every call is held to this
// session's destination and keeps the cache and the inactive set honest.
import type { On } from 'claude-code';
import { isDestinationId } from '../core/destinations.ts';
import { covers, objectKey } from '../core/session-info.ts';
import { type ModState, adtServer, mcpToolName } from './state.ts';
import { adopt } from './destination.ts';
import { currentSession } from './session.ts';
import { saveKept } from './kept.ts';

// adt-dev's tools, whatever the server is named (the adtServer option): the hook filters on the configured
// server's prefix, so every tool of it is bound to this session's destination, including ones added later.
const ADT_TOOL_PATTERN = /^mcp__.+__abap_/;

// adt-dev tools that Read and Edit replace on abap: paths. Hidden from every
// model so the native tools win; the mod's own $.mcp.call to them is unaffected.
export const SHADOWED_ADT_TOOLS = ['abap_object_read_file', 'abap_object_edit_file'];

// adt-dev tools that change source or activation state: a call drops the cached source.
export const ADT_WRITE_TOOLS = ['abap_object_activate', 'abap_object_create', 'abap_atc_quickfixes_apply', 'abap_object_edit_file', 'abap_object_run_action'];

/** An MCP result that reports an error itself ({ isError: true }). */
const isErrorResult = (result: unknown) => typeof result === 'object' && result !== null && 'isError' in result && result.isError === true;

export function registerAdtGuard(on: On, state: ModState) {
  // The raw source tools are never offered, to the main loop or any agent, nor callable by the model.
  on('tool.offer', async ($, e, next) => {
    if (SHADOWED_ADT_TOOLS.some(tool => e.tool === mcpToolName(adtServer(state), tool))) return { isOffered: false };
    return next(e);
  });

  // adt-dev calls must target this session's destination.
  on('tool.call', { tool: ADT_TOOL_PATTERN }, async ($, e, next) => {
    const server = adtServer(state);
    if (!e.tool.startsWith(mcpToolName(server, ''))) return next(e);
    // An MCP tool's input is open: read the fields this guard needs from it as plain data.
    const input: Readonly<Record<string, unknown>> = e;
    // The mod's own $.mcp.call comes through here too, and already goes to the session's destination. It must
    // not wait for the session: starting one lists the destinations through this very hook, and waited on
    // itself until the engine skipped the hook after 40 s.
    if (next.origin.plugin !== 'abap') {
      await adopt($, state, isDestinationId(input.destination) ? input.destination : undefined);
      const current = state.session ?? await currentSession($, state).catch(() => undefined);
      if (current && typeof input.destination === 'string' && input.destination !== current.config.destination) {
        return { deny: `This session is bound to ABAP destination ${current.config.destination}; call ${e.tool} again with destination "${current.config.destination}".` };
      }
    }
    // A write may touch any object (and its includes): drop all cached source, before and after it runs.
    const writes = ADT_WRITE_TOOLS.some(tool => e.tool === mcpToolName(server, tool));
    if (writes) state.session?.cache.invalidate();
    try {
      const outcome = await next(e);
      const failed = outcome.deny !== undefined || outcome.isError || isErrorResult(outcome.result);
      const { session } = state;
      if (!failed && session && e.tool === mcpToolName(server, 'abap_object_activate')) {
        const activated = (Array.isArray(input.objectIdentifiers) ? input.objectIdentifiers : []).map(objectKey).filter(Boolean) as string[];
        for (const [uri, saved] of session.inactive) if (activated.some(key => covers(key, saved))) session.inactive.delete(uri);
        await saveKept($, state);
      }
      return outcome;
    }
    finally { if (writes) state.session?.cache.invalidate(); }
  // A guard that fails is skipped and the call runs: one the model made that failed before next (the destination
  // listing threw or overran the budget) is refused rather than let through to whatever destination it names.
  }).catch(($, e, next) => {
    if (next.called || next.origin.plugin === 'abap' || !e.tool.startsWith(mcpToolName(adtServer(state), ''))) return next(e);
    return { deny: `The ABAP destination check for ${e.tool} did not finish, so the call was not made. Try it again.` };
  });
}
