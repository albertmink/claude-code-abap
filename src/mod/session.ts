// The session's ABAP side: started on the first remote call, stopped with Claude Code's session.
import type { EngineInterface, On } from 'claude-code';
import { Evidence } from '../core/evidence.ts';
import { SessionCache } from '../core/cache.ts';
import { KeyedLock } from '../core/locks.ts';
import { resolveDestination } from '../core/destinations.ts';
import { newSidecar, stopSidecar } from '../adt/ls-client.ts';
import type { Session } from '../operations.ts';
import { type ModState, DEFAULT_DESTINATION, adtServer } from './state.ts';
import { unreachable } from './contract.ts';
import { destinations, namedDestination, unboundError } from './destination.ts';

/** The running session, or a new one; concurrent first calls share one start. */
export async function currentSession($: EngineInterface, state: ModState): Promise<Session> {
  if (state.session) return state.session;
  state.starting ??= startSession($, state).finally(() => { state.starting = undefined; });
  return state.starting;
}

async function startSession($: EngineInterface, state: ModState): Promise<Session> {
  const named = await namedDestination($, state);
  const known = await destinations($, state);
  const found = resolveDestination(named ?? DEFAULT_DESTINATION, known);
  if (!found && !known.length) {
    // Nothing listed: most often the server isn't there under the configured name. Say so, not "unknown destination".
    const problem = await unreachable($, state);
    if (problem) throw new Error(problem);
  }
  if (!found) {
    if (!named) throw unboundError(state, known);
    throw new Error(`The configured destination "${named}" is not one ${adtServer(state)} lists${known.length ? ` (${known.map(d => d.id).join(', ')})` : ''}; set an exact destination or system ID.`);
  }
  const { options } = state;
  // Objects saved on another destination are not this session's to activate.
  if (state.inactiveFor !== found.id) state.inactive.clear();
  state.inactiveFor = found.id;
  state.session = {
    config: { destination: found.id, adtServer: adtServer(state), transportNumber: options.transportNumber || undefined, writeTransportable: options.writeTransportable === true, adtLsBinary: options.adtLsBinary || undefined, sncLib: options.sncLib || undefined },
    evidence: new Evidence(), sidecar: newSidecar(), cache: new SessionCache(), inactive: state.inactive, locks: new KeyedLock(),
  };
  return state.session;
}

export function registerSession(on: On, state: ModState) {
  on('session.end', async ($, e, next) => {
    if (state.session) await stopSidecar($, state.session.sidecar);
    return next(e);
  });
}
