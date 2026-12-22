import test from 'node:test';
import assert from 'node:assert/strict';
import { TtlLru } from '../src/core/ttl-lru.ts';

test('an entry reads until its TTL has passed, then is gone', () => {
  let now = 1000;
  const cache = new TtlLru<string, number>({ cap: 10, ttl: 100, now: () => now });
  cache.set('a', 1);
  now += 99;
  assert.equal(cache.get('a'), 1);
  now += 1;
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.size, 0);
});

test('past the cap the least recently written entry goes first; a rewrite makes an entry newest', () => {
  const cache = new TtlLru<string, number>({ cap: 2 });
  cache.set('a', 1).set('b', 2).set('a', 3).set('c', 4);
  assert.deepEqual([...cache.entries()], [['a', 3], ['c', 4]]);
  assert.equal(cache.get('b'), undefined);
});

test('without a TTL entries stay until the cap pushes them out', () => {
  let now = 0;
  const cache = new TtlLru<string, string>({ cap: 1, now: () => now });
  cache.set('a', 'x');
  now += 1e12;
  assert.equal(cache.get('a'), 'x');
});

test('entries() skips and drops expired entries; delete and clear forget', () => {
  let now = 0;
  const cache = new TtlLru<string, number>({ cap: 10, ttl: 10, now: () => now });
  cache.set('old', 1);
  now = 5;
  cache.set('new', 2);
  now = 12;
  assert.deepEqual([...cache.entries()], [['new', 2]]);
  assert.equal(cache.delete('new'), true);
  cache.set('x', 3);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('a cap below 1 is refused', () => {
  assert.throws(() => new TtlLru({ cap: 0 }), RangeError);
});
