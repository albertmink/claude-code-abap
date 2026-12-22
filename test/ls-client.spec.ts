import test from 'node:test';
import assert from 'node:assert/strict';
import { newSidecar, sidecarRequest } from '../src/adt/ls-client.ts';
import type { EngineInterface } from 'claude-code';
import { KeyedLock } from '../src/core/locks.ts';

const config = { destination: 'DEV_000_USER_EN', adtServer: 'adt-dev' };

// A fake $ for the sidecar: each opened child answers a request when `answer(child, id)` says so; otherwise its
// reads wait until it is closed. `clock.sleep` never fires on its own: a test aborts or the reply wins.
function fakeEngine(answer: (child: string, id: number) => boolean) {
  const log: string[] = [];
  let opened = 0;
  const waiting = new Map<string, (piece: unknown) => void>();
  const queued = new Map<string, unknown[]>();
  const $ = {
    plugin: { root: '/plugin' },
    clock: {
      sleep: (_ms: number, options?: { signal?: AbortSignal }) => new Promise<void>((_, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
    },
    process: {
      hookEnv: async () => ({}),
      open: async () => { const token = `c${opened++}`; log.push(`open ${token}`); return { token }; },
      send: async ({ token, text }: { token: string; text: string }) => {
        const { id } = JSON.parse(text);
        log.push(`send ${token}:${id}`);
        if (!answer(token, id)) return;
        const piece = { stream: 'stdout', text: JSON.stringify({ id, result: `reply ${id}` }) + '\n' };
        const resolve = waiting.get(token);
        if (resolve) { waiting.delete(token); resolve(piece); } else queued.set(token, [...(queued.get(token) ?? []), piece]);
      },
      read: ({ token }: { token: string }) => {
        const ready = queued.get(token)?.shift();
        return ready ? Promise.resolve(ready) : new Promise(resolve => waiting.set(token, resolve));
      },
      close: async ({ token }: { token: string }) => {
        log.push(`close ${token}`);
        waiting.get(token)?.({ exit: { code: null, signal: 'SIGKILL' } });
        waiting.delete(token);
      },
    },
  };
  // Only the nouns the sidecar client uses: the rest of $ is never reached.
  return { $: $ as unknown as EngineInterface, log };
}

test('an aborted request stops waiting, closes the sidecar, and the next request starts a fresh one', async () => {
  const { $, log } = fakeEngine(child => child === 'c1');
  const sidecar = newSidecar();
  const abort = new AbortController();
  const hung = sidecarRequest($, config, sidecar, { op: 'lsp' }, { signal: abort.signal });
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  await assert.rejects(hung, /interrupted/);
  assert.equal(await sidecarRequest($, config, sidecar, { op: 'lsp' }), 'reply 2');
  assert.deepEqual(log, ['open c0', 'send c0:1', 'close c0', 'open c1', 'send c1:2']);
});

test('a request whose call was interrupted before its turn is never sent', async () => {
  const { $, log } = fakeEngine(() => true);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(sidecarRequest($, config, newSidecar(), { op: 'lsp' }, { signal: abort.signal }), /before it reached/);
  assert.deepEqual(log, []);
});

test('requests to one sidecar go one at a time, in call order', async () => {
  const { $, log } = fakeEngine(() => true);
  const sidecar = newSidecar();
  const replies = await Promise.all([1, 2, 3].map(() => sidecarRequest($, config, sidecar, { op: 'lsp' }, { timeoutMs: 1000 })));
  assert.deepEqual(replies, ['reply 1', 'reply 2', 'reply 3']);
  assert.deepEqual(log, ['open c0', 'send c0:1', 'send c0:2', 'send c0:3']);
});

test('a keyed lock runs work per key in order, other keys side by side, and forgets idle keys', async () => {
  const lock = new KeyedLock(), order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = lock.run('a', async () => { await gate; order.push('a1'); });
  const second = lock.run('a', async () => { order.push('a2'); });
  await lock.run('b', async () => { order.push('b1'); });
  assert.equal(lock.held('a'), true);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['b1', 'a1', 'a2']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lock.size, 0);
});

test('a failed piece of work releases its key for the next', async () => {
  const lock = new KeyedLock();
  await assert.rejects(lock.run('a', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await lock.run('a', async () => 'next'), 'next');
});
