// /abap-destination and /abap-status.
import type { On } from 'claude-code';
import { status } from '../operations.ts';
import type { Destination } from '../core/destinations.ts';
import { type ModState, adtServer } from './state.ts';
import { bind, cachedDestinations, describe, destinationHint, destinations, offered, resolveCurrent } from './destination.ts';
import { currentSession } from './session.ts';
import { saveKept } from './kept.ts';
import { checkContract, unreachable } from './contract.ts';
import { contractStatus } from '../core/contract.ts';

export function registerCommands(on: On, state: ModState) {
  on('command.run', { command: 'abap-destination' }, async ($, e) => {
    const wanted = e.args.trim();
    if (!wanted) {
      const known = await destinations($, state);
      const current = await resolveCurrent($, state, known);
      const choices = offered(state, known);
      const others = known.filter(d => !choices.some(c => c.id === d.id));
      const row = (d: Destination) => `${d.id === current ? '* ' : '  '}${describe(d)}`;
      const sections = [
        current ? `Bound to ${current}.` : 'No destination bound.',
        ...(choices.length ? ['Offered:', ...choices.map(row)] : []),
        ...(others.length ? ['Other destinations:', ...others.map(row)] : []),
        known.length ? '' : await unreachable($, state) ?? `${adtServer(state)} listed no destinations.`,
        'Usage: /abap-destination <destination or system ID>',
      ];
      return { text: sections.filter(Boolean).join('\n') };
    }
    let id: string;
    try { id = await bind($, state, wanted); }
    catch (error) { return { text: (error as Error).message }; }
    // The user's own choice is saved as the /config row, so later sessions start with it. bind() has
    // already stopped the old language server, so the reload the write triggers leaves nothing running.
    const saved = await $.config.set({ key: 'abap.destination', value: id })
      .catch((error: unknown) => ({ deny: (error as Error).message }));
    if (saved?.deny) return { text: `Bound to ${id} for this session only; /config not updated: ${saved.deny}` };
    state.chosen = undefined;
    state.options = { ...state.options, destination: id };
    await saveKept($, state);
    return { text: `Bound to ${id} (saved in /config).` };
  });

  // The dim hint after '/abap-destination ' is all the menu shows once the space is typed (the typeahead gets no
  // empty word): name the logged-in destinations there, so they can be found before an ID is known.
  on('command.describe', { command: 'abap-destination' }, async ($, e, next) => {
    const described = await next(e);
    const known = await cachedDestinations($, state).catch(() => []);
    state.hinted = destinationHint(state, known);
    return { ...described, argumentHint: state.hinted };
  });

  // Like /doctor for the ABAP side: the session's state, then whether adt-dev offers every tool the mod calls.
  on('command.run', { command: 'abap-status' }, async ($) => {
    const server = adtServer(state);
    const contract = await checkContract($, state)
      .then(check => contractStatus(server, check), (error: Error) => `ADT contract: not checked: ${error.message}`);
    let session: string;
    try { session = await status($, await currentSession($, state)); }
    catch (error) { session = (error as Error).message; }
    return { text: `${session}\n\n${contract}` };
  });
}
