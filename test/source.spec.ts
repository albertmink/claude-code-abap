// Tests for src/adt/source.ts: fullSource and related functions
import test from 'node:test';
import assert from 'node:assert/strict';
import type { EngineInterface } from 'claude-code';
import { fullSource } from '../src/adt/source.ts';
import type { Config } from '../src/adt/source.ts';

function makeFakeAdt(options: { response?: { content: string; totalLines: number; truncated: boolean; continuation?: { nextOffset: number } }; errors?: Record<number, string> } = {}) {
  let callCount = 0;
  const $ = {
    mcp: {
      async call(_server: string, tool: string) {
        callCount++;
        if (options.errors?.[callCount]) {
          throw new Error(options.errors[callCount]);
        }
        if (tool === 'abap_object_read_file') {
          const response = options.response || {
            content: 'line 1\nline 2\nline 3',
            totalLines: 3,
            truncated: false,
          };
          return {
            isError: false,
            content: [{ type: 'text', text: JSON.stringify(response) }],
            structuredContent: response,
          };
        }
        throw new Error(`Unexpected tool: ${tool}`);
      },
    },
  } as unknown as EngineInterface;

  return { $, getCallCount: () => callCount };
}

test('fullSource reads a small file in one call', async () => {
  const { $, getCallCount } = makeFakeAdt({
    response: { content: 'code', totalLines: 1, truncated: false },
  });
  const config: Config = { destination: 'TEST', adtServer: 'adt-dev' };
  const result = await fullSource($, config, 'test://uri');
  assert.equal(result, 'code');
  assert.equal(getCallCount(), 1);
});

test('fullSource tries limit=1,000,000 first; on RANGE_TOO_LARGE, falls back to paging', async () => {
  let callCount = 0;
  const limits: number[] = [];
  const $ = {
    mcp: {
      async call(_server: string, _tool: string, args: Record<string, unknown>) {
        callCount++;
        const limit = args.limit as number;
        limits.push(limit);
        if (callCount === 1 && limit === 1_000_000) {
          throw new Error('RANGE_TOO_LARGE error');
        }
        return {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ content: 'code', totalLines: 1, truncated: false }) }],
          structuredContent: { content: 'code', totalLines: 1, truncated: false },
        };
      },
    },
  } as unknown as EngineInterface;
  const config: Config = { destination: 'TEST', adtServer: 'adt-dev' };
  const result = await fullSource($, config, 'test://uri');
  assert.equal(result, 'code');
  assert.equal(limits[0], 1_000_000);
  assert.equal(limits[1], 2000);
});

test('fullSource pages at continuation offsets and joins with newline', async () => {
  let callCount = 0;
  const $ = {
    mcp: {
      async call(_server: string, _tool: string, args: Record<string, unknown>) {
        callCount++;
        const offset = (args.offset as number) || 1;
        if (offset === 1) {
          return {
            isError: false,
            content: [{ type: 'text', text: JSON.stringify({ content: 'lines 1-2000', totalLines: 4000, truncated: true, continuation: { nextOffset: 2001 } }) }],
            structuredContent: { content: 'lines 1-2000', totalLines: 4000, truncated: true, continuation: { nextOffset: 2001 } },
          };
        }
        return {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ content: 'lines 2001-4000', totalLines: 4000, truncated: false }) }],
          structuredContent: { content: 'lines 2001-4000', totalLines: 4000, truncated: false },
        };
      },
    },
  } as unknown as EngineInterface;
  const config: Config = { destination: 'TEST', adtServer: 'adt-dev' };
  const result = await fullSource($, config, 'test://uri');
  assert.equal(result, 'lines 1-2000\nlines 2001-4000');
  assert.equal(callCount, 2);
});

test('fullSource throws if totalLines changes while reading', async () => {
  const $ = {
    mcp: {
      async call(_server: string, _tool: string, args: Record<string, unknown>) {
        const offset = (args.offset as number) || 1;
        const totalLines = offset === 1 ? 1000 : 2000;
        return {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ content: 'x', totalLines, truncated: offset === 1, ...(offset === 1 && { continuation: { nextOffset: 2001 } }) }) }],
          structuredContent: { content: 'x', totalLines, truncated: offset === 1, ...(offset === 1 && { continuation: { nextOffset: 2001 } }) },
        };
      },
    },
  } as unknown as EngineInterface;
  const config: Config = { destination: 'TEST', adtServer: 'adt-dev' };
  await assert.rejects(() => fullSource($, config, 'test://uri'), /changed while it was being read/);
});

// read() over a fake ADT whose saved and active texts the test changes, counting ACTIVE downloads.
async function readSession() {
  const { read } = await import('../src/operations.ts');
  const { SessionCache, SOURCE_TTL_MS } = await import('../src/core/cache.ts');
  const { Evidence } = await import('../src/core/evidence.ts');
  const { KeyedLock } = await import('../src/core/locks.ts');
  const system = { saved: 'CLASS a.\nENDCLASS.', active: 'CLASS a.\nENDCLASS.' as string | undefined, reads: { INACTIVE: 0, ACTIVE: 0 } as Record<string, number> };
  const $ = {
    mcp: {
      async call(_server: string, _tool: string, args: Record<string, unknown>) {
        const version = args.version as string;
        system.reads[version]!++;
        const content = version === 'ACTIVE' ? system.active : system.saved;
        if (content === undefined) return { isError: true, content: [{ type: 'text', text: 'no active version' }] };
        const page = { content, totalLines: content.split('\n').length, truncated: false };
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(page) }], structuredContent: page };
      },
    },
  } as unknown as EngineInterface;
  let now = 0;
  const session = {
    config: { destination: 'TEST', adtServer: 'adt-dev' }, evidence: new Evidence(), sidecar: { buffer: '', nextId: 1, queue: Promise.resolve() },
    cache: new SessionCache(SOURCE_TTL_MS, () => now), inactive: new Map<string, string>(), locks: new KeyedLock(),
  };
  const uri = 'abap:/repotree-v1/TEST/x/zcl_a.clas.abap';
  const version = async () => {
    const out = await read($, session as never, { file_path: uri });
    return out.context![0]!.split('\n')[2]!;
  };
  return { system, session, uri, version, expire: () => { now += SOURCE_TTL_MS; } };
}

test('a Read after the TTL of a saved text last found active downloads only that text', async () => {
  const { system, version, expire } = await readSession();
  const first = await version();
  assert.deepEqual(system.reads, { INACTIVE: 1, ACTIVE: 1 });
  expire();
  assert.equal(await version(), first);
  assert.deepEqual(system.reads, { INACTIVE: 2, ACTIVE: 1 });
});

test('a changed saved text, or one last found inactive, is compared with ACTIVE again', async () => {
  const { system, version, expire } = await readSession();
  await version();
  // Someone saves without activating: the saved text changed, so it is compared again.
  system.saved = 'CLASS a.\n  \"changed\nENDCLASS.';
  expire();
  const waiting = await version();
  assert.deepEqual(system.reads, { INACTIVE: 2, ACTIVE: 2 });
  // They activate it: the saved text is unchanged, but it was last found inactive, so it is compared again.
  system.active = system.saved;
  expire();
  const activated = await version();
  assert.notEqual(activated, waiting);
  assert.deepEqual(system.reads, { INACTIVE: 3, ACTIVE: 3 });
});

test('a Read that finds the saved text active clears an object this session saved', async () => {
  const { system, session, uri, version, expire } = await readSession();
  session.inactive.set(uri, 'ZCL_A.CLAS');
  system.active = undefined;
  await version();
  assert.ok(session.inactive.has(uri));
  system.active = system.saved;
  expire();
  await version();
  assert.equal(session.inactive.has(uri), false);
});
