import test from 'node:test';
import assert from 'node:assert/strict';
import type { EngineInterface } from 'claude-code';
import { newState } from '../src/mod/state.ts';
import { restoreKept, saveKept } from '../src/mod/kept.ts';

/** A $ with only $.state, holding one value as the host does across a reload. */
function fakeState(initial?: unknown) {
  let value = initial, writes = 0;
  const $ = { state: {
    get: async () => ({ value, version: writes }),
    set: async (_ref: unknown, next: unknown) => { value = next; writes++; return { isSet: true, version: writes }; },
  } } as unknown as EngineInterface;
  return { $, held: () => value, writes: () => writes };
}

const URI = 'abap:/repotree-v1/DEV_000_U_EN/zcl_a.clas.abap';

test('a new load takes back the destination and the inactive set an earlier load kept', async () => {
  const host = fakeState();
  const before = newState({});
  before.chosen = 'DEV_000_U_EN';
  before.inactiveFor = 'DEV_000_U_EN';
  before.inactive.set(URI, 'ZCL_A.CLAS');
  before.told = 'block';
  await saveKept(host.$, before);

  const after = newState({});
  await restoreKept(host.$, after);
  assert.equal(after.chosen, 'DEV_000_U_EN');
  assert.equal(after.inactiveFor, 'DEV_000_U_EN');
  assert.deepEqual([...after.inactive], [[URI, 'ZCL_A.CLAS']]);
  assert.equal(after.told, 'block');
  // Nothing changed since: no second write.
  await saveKept(host.$, after);
  assert.equal(host.writes(), 1);
});

test("this load's own choice wins over the kept one; a malformed value is ignored", async () => {
  const kept = fakeState({ destination: 'OLD_000_U_EN', inactiveFor: null, inactive: [] });
  const mine = newState({});
  mine.chosen = 'NEW_000_U_EN';
  await restoreKept(kept.$, mine);
  assert.equal(mine.chosen, 'NEW_000_U_EN');

  for (const bad of [42, 'x', { destination: 7, inactiveFor: null, inactive: [] }, { destination: null, inactiveFor: null, inactive: 'no' }]) {
    const state = newState({});
    await restoreKept(fakeState(bad).$, state);
    assert.equal(state.chosen, undefined);
    assert.equal(state.inactive.size, 0);
  }
  // Pairs that are not [string, string] are dropped, the rest kept.
  const state = newState({});
  await restoreKept(fakeState({ destination: null, inactiveFor: 'D', inactive: [[URI, 'ZCL_A.CLAS'], [1, 2], 'z'] }).$, state);
  assert.deepEqual([...state.inactive], [[URI, 'ZCL_A.CLAS']]);
});

test('a host that refuses $.state costs only the keeping', async () => {
  const $ = { state: { get: async () => { throw new Error('no'); }, set: async () => { throw new Error('no'); } } } as unknown as EngineInterface;
  const state = newState({});
  await restoreKept($, state);
  state.chosen = 'D';
  await saveKept($, state);
  assert.equal(state.chosen, 'D');
});

test('a kept value the engine puts back (resume, rewind) replaces what this load holds; its own writes do not', async () => {
  const { registerKept } = await import('../src/mod/kept.ts');
  let hook: ((...args: unknown[]) => Promise<unknown>) | undefined;
  const on = ((_event: string, _matcher: unknown, h: typeof hook) => { hook = h; }) as unknown as Parameters<typeof registerKept>[0];
  const state = newState({});
  registerKept(on, state);
  const next = async () => ({ isSet: true, version: 1 });
  state.chosen = 'NOW_000_U_EN';
  state.told = 'block now';
  await saveKept(fakeState().$, state);
  // The mod's own write echoing through state.set changes nothing.
  await hook!({}, { plugin: 'abap', key: 'session', value: JSON.parse(state.kept!) }, next);
  assert.equal(state.chosen, 'NOW_000_U_EN');
  // An older value coming back with the transcript wins.
  await hook!({}, { plugin: 'abap', key: 'session', value: { destination: null, inactiveFor: 'D', inactive: [[URI, 'ZCL_A.CLAS']], told: 'block then' } }, next);
  assert.equal(state.chosen, undefined);
  assert.deepEqual([...state.inactive], [[URI, 'ZCL_A.CLAS']]);
  assert.equal(state.told, 'block then');
});
