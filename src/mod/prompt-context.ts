// What the model is told about the ABAP side: the abapSession block (like git status), repeated once it
// changed, and the source an @abap: mention attaches.
import type { EngineInterface, On } from 'claude-code';
import { mention } from '../operations.ts';
import { parseMention } from '../core/mention.ts';
import { destinationOfUri } from '../core/destinations.ts';
import { type AbapState, abapStateBlock } from '../core/session-info.ts';
import type { ModState } from './state.ts';
import { adopt, cachedDestinations, describe, offered, resolveCurrent } from './destination.ts';
import { currentSession } from './session.ts';
import { heldTold, restoreKept, saveKept } from './kept.ts';
import { knownContract } from './contract.ts';
import { contractLine, serverLine } from '../core/contract.ts';
import { adtServer } from './state.ts';

/** The session's ABAP side as the model is told it: where abap: paths go, the transport, what waits for activation. */
async function abapState($: EngineInterface, state: ModState): Promise<AbapState> {
  await restoreKept($, state);
  const known = await cachedDestinations($, state);
  // Looked up, not bound: telling the model must not stop a later URI from being adopted.
  const id = await resolveCurrent($, state, known);
  const check = await knownContract($, state), server = adtServer(state);
  const contract = !check ? undefined
    : !check.connected ? serverLine(server, check.candidates)
    : check.missing.length ? contractLine(server, check.missing) : undefined;
  if (!id) return { inactive: [], offered: offered(state, known).map(describe), contract };
  const { session } = state;
  return {
    contract,
    server,
    destination: { id, loggedIn: known.find(d => d.id === id)?.loggedIn },
    transportNumber: session?.config.transportNumber ?? (state.options.transportNumber || undefined),
    inactive: state.inactiveFor === id ? [...new Set(state.inactive.values())].sort() : [],
  };
}

export function registerPromptContext(on: On, state: ModState) {
  // Like the git status block: where abap: paths go, given once with the conversation's first message.
  // Only that first block reaches the model, so it is what `told` holds for the rest of the conversation.
  on('prompt.context', async ($, e, next) => {
    const answer = await next(e);
    try {
      const block = abapStateBlock(await abapState($, state));
      state.told = await heldTold($) ?? block;
      await saveKept($, state);
      return { ...answer, blocks: [...answer.blocks, { name: 'abapSession', text: block }] };
    } catch { return answer; }
  });

  // A prompt sent after the destination, transport or inactive objects changed carries the block again.
  // After a reload or a resume the block last told comes back from $.state (kept.ts), so the change is told too.
  on('prompt.submit', async ($, e, next) => {
    await restoreKept($, state);
    if (state.told === undefined) return next(e);
    let now: string;
    try { now = abapStateBlock(await abapState($, state)); } catch { return next(e); }
    if (now === state.told) return next(e);
    state.told = now;
    const answer = await next({ ...e, context: [...(e.context ?? []), `The ABAP session changed:\n${now}`] });
    // After next: a $.state write ahead of it lost the context in a live -p resume.
    await saveKept($, state);
    return answer;
  });

  // @abap:<NAME> in a sent prompt attaches the object's source, as @file attaches a file. The engine resolves
  // the mention to <cwd>/abap:…, which is never read: the source comes from SAP instead.
  // What was attached (whole source, outline or a window, and why) is the model's first line of the block, and the
  // person's: a dim line under the prompt row that carries the mention (render.ts).
  on('prompt.mention', { mention: /^abap:/ }, async ($, e) => {
    const wanted = parseMention(e.mention);
    if (!wanted) return { deny: `@${e.mention} is not an ABAP object name: use @abap:<NAME>[.<TYPE>], optionally with #L10-20.` };
    try {
      await adopt($, state, destinationOfUri(wanted.path));
      const current = await currentSession($, state);
      const { context, attached } = await mention($, current, e.mention, wanted);
      state.mentions.set(e.mention, attached.summary);
      $.ui.invalidate('ui.render');
      return { type: null, context: [context] };
    } catch (error) {
      return { deny: `@${e.mention} could not be attached: ${(error as Error).message}` };
    }
  });
}
