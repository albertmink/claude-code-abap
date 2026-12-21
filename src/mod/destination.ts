// Which ADT destination abap: paths go to: chosen in this session, configured, or the default; and
// binding a session to one.
import type { EngineInterface } from 'claude-code';
import { stopSidecar } from '../adt/ls-client.ts';
import { type Destination, completeDestination, offeredDestinations, parseDestinationList, resolveDestination, splitList } from '../core/destinations.ts';
import { type ModState, DEFAULT_DESTINATION, DEFAULT_OFFERED, adtServer } from './state.ts';
import { restoreKept, saveKept } from './kept.ts';
import { contentText } from '../core/json.ts';

export const describe = (d: Destination) => d.id + (d.loggedIn ? '' : ' (not logged in)');

/** The destination named for this session (chosen, /config, environment), before the default. */
export async function namedDestination($: EngineInterface, state: ModState): Promise<string | undefined> {
  await restoreKept($, state);
  return state.chosen || state.options.destination || await $.env.get('CLAUDE_CODE_ABAP_DESTINATION') || undefined;
}

/** adt-dev's destinations, or [] when it can't list them. */
export async function destinations($: EngineInterface, state: ModState): Promise<Destination[]> {
  try {
    const response = await $.mcp.call(adtServer(state), 'abap_destination_list', {});
    if (response.isError) return [];
    const text = contentText(response.content);
    return parseDestinationList(response.structuredContent ?? text);
  } catch { return []; }
}

/** The destinations from one listing kept briefly: the typeahead asks on every keystroke. */
export function cachedDestinations($: EngineInterface, state: ModState): Promise<Destination[]> {
  let known = state.listing.get('all');
  if (!known) {
    const listing = known = destinations($, state);
    state.listing.set('all', listing);
    // An empty listing (adt-dev not connected yet, as at an interactive session's start) is not kept.
    void listing.then(found => {
      if (!found.length && state.listing.get('all') === listing) state.listing.delete('all');
      // The command menu keeps a described hint for the session: ask again when it would name others.
      if (found.length && destinationHint(state, found) !== state.hinted) {
        try { void Promise.resolve($.ui.invalidate('command.describe')).catch(() => {}); } catch { /* the hint stays as it was */ }
      }
    });
  }
  return known;
}

/**
 * Where abap: paths go now: the bound session's destination, else the named or default one looked up
 * in `known`. Only looked up, never bound, so a later canonical URI can still be adopted.
 */
export async function resolveCurrent($: EngineInterface, state: ModState, known: Destination[]): Promise<string | undefined> {
  return state.session?.config.destination
    ?? resolveDestination(await namedDestination($, state) ?? DEFAULT_DESTINATION, known)?.id;
}

const HINTED = 3;

/** /abap-destination's argument hint: the logged-in destinations, offered first, the rest counted. */
export function destinationHint(state: ModState, known: Destination[]): string {
  const ids = completeDestination('', known.filter(d => d.loggedIn), offered(state, known)).map(d => d.id);
  if (!ids.length) return DESTINATION_HINT;
  const more = ids.length - HINTED;
  return `<${ids.slice(0, HINTED).join(' | ')}${more > 0 ? ` | ${more} more` : ''}>`;
}

export const DESTINATION_HINT = '<destination or system ID>';

export function offered(state: ModState, known: Destination[]): Destination[] {
  return offeredDestinations(splitList(state.options.offeredDestinations || DEFAULT_OFFERED), known);
}

export function unboundError(state: ModState, known: Destination[]): Error {
  const choices = offered(state, known);
  const list = choices.length ? choices : known.filter(d => d.loggedIn);
  const offer = list.length ? ` Offer the user: ${list.map(describe).join(', ')}.` : '';
  return new Error(`No ADT destination is bound to this session.${offer} Ask the user which destination to use (never pick one yourself), then call mcp__abap__destination with it; the user can also run /abap-destination <ID>, or set it in /config (abap → ADT destination).`);
}

/** Binds the session to a destination or system ID; switching drops the old one's evidence and language server. */
export async function bind($: EngineInterface, state: ModState, wanted: string): Promise<string> {
  const known = await destinations($, state);
  const found = resolveDestination(wanted, known);
  if (!found) {
    throw new Error(known.length
      ? `${adtServer(state)} has no destination or system "${wanted}". Known: ${known.map(describe).join(', ')}.`
      : `"${wanted}" is not a destination ID (system_client_user_language, e.g. DEV_000_USER_EN).`);
  }
  if (state.session && state.session.config.destination !== found.id) {
    await stopSidecar($, state.session.sidecar).catch(() => {});
    state.session = undefined;
  }
  state.chosen = found.id;
  await saveKept($, state);
  return found.id;
}

/** A session nobody named a destination for takes the one a canonical URI or an adt-dev call names. */
export async function adopt($: EngineInterface, state: ModState, destination: string | undefined): Promise<void> {
  if (destination && !state.session && !await namedDestination($, state)) await bind($, state, destination).catch(() => {});
}
