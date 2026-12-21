import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionCache, SOURCE_TTL_MS } from '../src/core/cache.ts';

test('names stay cached for the session; sources expire after the TTL', () => {
  let now = 1000;
  const cache = new SessionCache(SOURCE_TTL_MS, () => now);
  cache.rememberUri({ objectName: 'ZCL_A', objectType: 'CLAS' }, 'abap:/a');
  assert.equal(cache.uriFor({ objectName: 'ZCL_A', objectType: 'CLAS' }), 'abap:/a');
  assert.equal(cache.uriFor({ objectName: 'ZCL_A' }), undefined);
  cache.rememberSource('abap:/a', 'src');
  now += SOURCE_TTL_MS - 1;
  assert.equal(cache.source('abap:/a'), 'src');
  now += 1;
  assert.equal(cache.source('abap:/a'), undefined);
  now += 10 * SOURCE_TTL_MS;
  assert.equal(cache.uriFor({ objectName: 'ZCL_A', objectType: 'CLAS' }), 'abap:/a');
});

test('invalidate drops one URI or every source, never the names', () => {
  const cache = new SessionCache();
  cache.rememberUri({ objectName: 'A' }, 'abap:/a');
  cache.rememberSource('abap:/a', 'a'); cache.rememberSource('abap:/b', 'b');
  cache.invalidate('abap:/a');
  assert.equal(cache.source('abap:/a'), undefined);
  assert.equal(cache.source('abap:/b'), 'b');
  cache.invalidate();
  assert.equal(cache.source('abap:/b'), undefined);
  assert.equal(cache.uriFor({ objectName: 'A' }), 'abap:/a');
});

test('a cached source keeps its version state and loses it with the source', () => {
  let now = 0;
  const cache = new SessionCache(SOURCE_TTL_MS, () => now);
  cache.rememberSource('abap:/a', 'a', 'inactive');
  cache.rememberSource('abap:/b', 'b');
  assert.equal(cache.version('abap:/a'), 'inactive');
  assert.equal(cache.version('abap:/b'), 'unknown');
  now += SOURCE_TTL_MS;
  assert.equal(cache.version('abap:/a'), undefined);
});

test('names and sources are capped: the oldest written goes first', async () => {
  const { NAMES_KEPT, SOURCES_KEPT } = await import('../src/core/cache.ts');
  const cache = new SessionCache();
  for (let i = 0; i <= NAMES_KEPT; i++) cache.rememberUri({ objectName: `N${i}` }, `abap:/n${i}`);
  assert.equal(cache.uriFor({ objectName: 'N0' }), undefined);
  assert.equal(cache.uriFor({ objectName: `N${NAMES_KEPT}` }), `abap:/n${NAMES_KEPT}`);
  for (let i = 0; i <= SOURCES_KEPT; i++) cache.rememberSource(`abap:/s${i}`, 'src');
  assert.equal(cache.source('abap:/s0'), undefined);
  assert.equal(cache.source(`abap:/s${SOURCES_KEPT}`), 'src');
});

test('a class include list stays for the session; an unknown change drops it', () => {
  let now = 0;
  const cache = new SessionCache(SOURCE_TTL_MS, () => now);
  cache.rememberIncludes('abap:/a.clas.abap', ['abap:/a.clas.testclasses.abap']);
  now += 100 * SOURCE_TTL_MS;
  cache.invalidate('abap:/a.clas.abap');
  assert.deepEqual(cache.includes('abap:/a.clas.abap'), ['abap:/a.clas.testclasses.abap']);
  cache.invalidate();
  assert.equal(cache.includes('abap:/a.clas.abap'), undefined);
});

test('the hash last found active outlives the source TTL; invalidate drops it', () => {
  let now = 0;
  const cache = new SessionCache(SOURCE_TTL_MS, () => now);
  cache.rememberSource('abap:/a', 'a', 'active'); cache.rememberActive('abap:/a', 'h1');
  cache.rememberActive('abap:/b', 'h2');
  now += 10 * SOURCE_TTL_MS;
  assert.equal(cache.source('abap:/a'), undefined);
  assert.equal(cache.activeHash('abap:/a'), 'h1');
  cache.rememberActive('abap:/a', undefined);
  assert.equal(cache.activeHash('abap:/a'), undefined);
  cache.invalidate('abap:/b');
  assert.equal(cache.activeHash('abap:/b'), undefined);
  cache.rememberActive('abap:/c', 'h3'); cache.invalidate();
  assert.equal(cache.activeHash('abap:/c'), undefined);
});
