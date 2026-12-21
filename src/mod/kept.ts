// What the mod keeps in $.state for the conversation: the chosen destination, the objects saved but not
// activated, and the abapSession block the model last got. $.state outlives a reload of the mod's code;
// `lasts: "transcript"` brings it back on a resume, a fork or a rewind too. Evidence, the cache and the language server are not kept: an Edit after a
// reload needs a fresh Read, as at the start.
import type { EngineInterface, On } from 'claude-code';
import type { AbapKeptSession } from '../../types/index.d.ts';
import type { ModState } from './state.ts';

// The transcript is the model's to read and the user's to edit: take only well-formed values from it.
function parseKept(value: unknown): AbapKeptSession | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { destination, inactiveFor, inactive } = value as Record<string, unknown>;
  const name = (v: unknown) => v === null || (typeof v === 'string' && v.length > 0);
  const told = (value as Record<string, unknown>).told ?? null;
  if (!name(destination) || !name(inactiveFor) || !Array.isArray(inactive) || !(told === null || typeof told === 'string')) return undefined;
  const pairs = inactive.filter((pair): pair is [string, string] =>
    Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string');
  return { destination: destination as string | null, inactiveFor: inactiveFor as string | null, inactive: pairs, told };
}

/**
 * After a hot reload the host still holds the value: take it back once, on first use; this load's own
 * choices win. A value coming back with the transcript (resume, fork, rewind) arrives as a state.set
 * instead (registerKept), possibly after this read.
 */
export async function restoreKept($: EngineInterface, state: ModState): Promise<void> {
  state.restoring ??= readKept($, state);
  return state.restoring;
}

async function readKept($: EngineInterface, state: ModState): Promise<void> {
  let kept: AbapKeptSession | undefined;
  try { kept = parseKept((await $.state.get({ plugin: 'abap', key: 'session' })).value); }
  catch { return; }
  if (!kept) return;
  state.chosen ??= kept.destination ?? undefined;
  if (!state.inactive.size && kept.inactiveFor) {
    state.inactiveFor = kept.inactiveFor;
    for (const [uri, object] of kept.inactive) state.inactive.set(uri, object);
  }
  state.told ??= kept.told ?? undefined;
  state.kept = JSON.stringify(kept);
}

/**
 * The abapSession block this conversation was given, as the host holds it: the engine sends a plugin's
 * block with a conversation's first message only, so once there is one, a later prompt.context (another
 * turn, a resume, a fork) must not replace it. A /clear starts without it.
 */
export async function heldTold($: EngineInterface): Promise<string | undefined> {
  try { return parseKept((await $.state.get({ plugin: 'abap', key: 'session' })).value)?.told ?? undefined; }
  catch { return undefined; }
}

/** A kept value the engine puts back replaces what this load holds: on a rewind it is the older truth. */
function applyKept(state: ModState, kept: AbapKeptSession): void {
  state.chosen = kept.destination ?? undefined;
  state.inactive.clear();
  for (const [uri, object] of kept.inactive) state.inactive.set(uri, object);
  state.inactiveFor = kept.inactiveFor ?? undefined;
  state.told = kept.told ?? undefined;
  state.kept = JSON.stringify(kept);
}

export function registerKept(on: On, state: ModState) {
  // The engine raises state.set for a kept value coming back. The mod's own writes match state.kept and are
  // left alone; anything else is applied.
  on('state.set', { plugin: 'abap', key: 'session' }, async ($, e, next) => {
    const answer = await next(e);
    const kept = parseKept(e.value);
    if (kept && JSON.stringify(kept) !== state.kept) applyKept(state, kept);
    return answer;
  });
}

/** Writes the chosen destination and the inactive set when they changed since the last write. */
export async function saveKept($: EngineInterface, state: ModState): Promise<void> {
  const value: AbapKeptSession = {
    destination: state.chosen ?? null,
    inactiveFor: state.inactive.size ? state.inactiveFor ?? null : null,
    inactive: [...state.inactive],
    told: state.told ?? null,
  };
  const text = JSON.stringify(value);
  if (text === state.kept) return;
  state.kept = text;
  try { await $.state.set({ plugin: 'abap', key: 'session' }, value, { lasts: 'transcript' }); }
  catch { /* only the next reload or resume loses it */ }
}
