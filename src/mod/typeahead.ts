// Typeahead: /abap-destination completes its first argument from adt-dev's destinations, and once the
// command name is typed out offers it whole with each destination, so they show before an ID is known;
// @abap:<prefix> completes an object name from ADT's object search.
import type { EngineInterface, On } from 'claude-code';
import { listObjects } from '../adt/source.ts';
import { completeDestination } from '../core/destinations.ts';
import { mentionPrefix, mentionSuggestions, narrowed } from '../core/mention.ts';
import { type ModState, type SearchEntry, adtServer, boundDestination } from './state.ts';
import { cachedDestinations, offered, resolveCurrent } from './destination.ts';

/**
 * Object rows for an @abap: prefix: one search per prefix and destination, kept briefly; a longer prefix
 * is answered from a shorter one's complete list without asking ADT again.
 */
async function mentionRows($: EngineInterface, state: ModState, prefix: string, signal?: AbortSignal) {
  // Typing must not bind the session (that would stop a later URI from being adopted): only look up where it would go.
  const destination = await resolveCurrent($, state, await cachedDestinations($, state));
  if (!destination) return [];
  for (const [key, entry] of state.searches.entries()) {
    const [dest, cachedPrefix] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)];
    const rows = dest === destination ? narrowed(entry.settled, cachedPrefix, prefix) : undefined;
    if (rows) return mentionSuggestions(rows, prefix);
  }
  const key = `${destination}|${prefix}`;
  let entry = state.searches.get(key);
  if (!entry) {
    // A newer keystroke has already replaced this token: don't start a search nobody will see.
    if (signal?.aborted) return [];
    const found = listObjects($, { destination, adtServer: adtServer(state) }, `${prefix}*`, [], []);
    const created: SearchEntry = { found };
    found.then(rows => { created.settled = rows; }, () => { state.searches.delete(key); });
    state.searches.set(key, entry = created);
  }
  return mentionSuggestions(await entry.found, prefix);
}

const DESTINATION_COMMAND = '/abap-destination';

export function registerTypeahead(on: On, state: ModState) {
  on('prompt.autocomplete', async ($, e, next) => {
    const prefix = mentionPrefix(e.token);
    if (prefix !== null) {
      const mine = await mentionRows($, state, prefix, next.signal).catch(() => []);
      const { suggestions } = await next(e);
      return { suggestions: [...mine, ...suggestions] };
    }
    // The engine asks for no empty word, so the destinations can't wait for the argument: once the command
    // name is typed out (not while /abap, /abap-dest… still complete the command), each row is the whole
    // command with one destination.
    const naming = e.start === e.text.length - e.text.trimStart().length
      && e.token.toLowerCase() === DESTINATION_COMMAND;
    const command = /^\s*\/abap-destination\s+/.exec(e.text);
    const argument = command && e.start === command[0].length;
    if (!naming && !argument) return next(e);
    const known = await cachedDestinations($, state).catch(() => []);
    const current = boundDestination(state);
    const mine = completeDestination(naming ? '' : e.token, known, offered(state, known)).map(d => {
      const description = [d.id === current ? 'current' : '', d.loggedIn ? '' : 'not logged in'].filter(Boolean).join(' · ');
      // The row shows the ID alone: the whole command as its label is cut from the left in a narrow menu.
      const row = naming ? { text: `${DESTINATION_COMMAND} ${d.id}`, label: d.id } : { text: d.id };
      return description ? { ...row, description } : row;
    });
    const { suggestions } = await next(e);
    return { suggestions: [...mine, ...suggestions] };
  });
}
