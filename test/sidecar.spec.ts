import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, access, utimes, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { findSncLib } from '../sidecar/discover.ts';

const root = resolve(import.meta.dirname, '..');
const fake = resolve(import.meta.dirname, 'fixtures/fake-adt-ls.ts');
const URI = 'abap:/repotree-v1/DEST/%24tmp/zcl_demo.clas.abap';

type Reply = { id: number; result?: any; error?: string };

class Sidecar {
  child: ChildProcess;
  data: string;
  fakeLog: string;
  lines: string[] = [];
  stderr = '';
  exit: Promise<number | null>;
  #waiting = new Map<number, (reply: Reply) => void>();
  #replies = new Map<number, Reply>();
  #nextId = 1;

  constructor(data: string, env: Record<string, string> = {}) {
    this.data = data;
    this.fakeLog = resolve(data, 'fake.log');
    this.child = spawn(process.execPath, ['sidecar/main.ts'], {
      cwd: root,
      env: { ...process.env, ABAP_DESTINATION: 'DEST', ADT_LS_BIN: fake, CLAUDE_PLUGIN_DATA: data, FAKE_ADT_LOG: this.fakeLog, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr!.on('data', chunk => { this.stderr += chunk; });
    createInterface({ input: this.child.stdout! }).on('line', line => {
      this.lines.push(line);
      const reply: Reply = JSON.parse(line); // throws (failing the test run) if stdout holds anything but JSON
      const waiting = this.#waiting.get(reply.id);
      if (waiting) { this.#waiting.delete(reply.id); waiting(reply); } else this.#replies.set(reply.id, reply);
    });
    this.exit = new Promise(done => this.child.once('exit', code => done(code)));
  }

  send(request: Record<string, unknown>): Promise<Reply> {
    const id = this.#nextId++;
    this.child.stdin!.write(`${JSON.stringify({ id, ...request })}\n`);
    return new Promise(done => {
      const early = this.#replies.get(id);
      if (early) done(early); else this.#waiting.set(id, done);
    });
  }

  async fakeEvents(): Promise<any[]> {
    const text = await readFile(this.fakeLog, 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  }

  // The didClose notification is written before the reply but the fake may log it a moment later.
  async fakeEventsUntil(done: (events: any[]) => boolean): Promise<any[]> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const events = await this.fakeEvents();
      if (done(events)) return events;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return this.fakeEvents();
  }

  async finish(): Promise<number | null> {
    this.child.stdin!.end();
    return this.exit;
  }
}

async function withSidecar(env: Record<string, string>, body: (sidecar: Sidecar) => Promise<void>): Promise<void> {
  const data = await mkdtemp(resolve(tmpdir(), 'claude-code-abap-sidecar-'));
  const sidecar = new Sidecar(data, env);
  try {
    await body(sidecar);
  } finally {
    if (sidecar.child.exitCode === null) sidecar.child.kill('SIGKILL');
    await sidecar.exit;
    await rm(data, { recursive: true, force: true });
  }
}

const definition = (extra: Record<string, unknown> = {}) => ({
  op: 'lsp', uri: URI, method: 'textDocument/definition', position: { line: 3, character: 7 }, content: 'CLASS zcl_demo.\n', languageId: 'abap', ...extra,
});

test('status before start reports not started and does not launch ADT', async () => {
  await withSidecar({}, async sidecar => {
    const reply = await sidecar.send({ op: 'status' });
    assert.deepEqual(reply, { id: 1, result: { started: false, serverInfo: null, binary: fake, instance: null } });
    assert.deepEqual(await sidecar.fakeEvents(), []);
    assert.equal(await sidecar.finish(), 0);
    assert.equal(sidecar.stderr, '');
  });
});

test('first lsp request lazily starts ADT; definition round-trips with didOpen/didChange/didClose order', async () => {
  await withSidecar({}, async sidecar => {
    const reply = await sidecar.send(definition());
    assert.equal(reply.error, undefined);
    assert.deepEqual(reply.result, [{ uri: URI, range: { start: { line: 3, character: 7 }, end: { line: 3, character: 7 } } }]);

    const events = await sidecar.fakeEventsUntil(list => list.some(event => event.method === 'textDocument/didClose'));
    const start = events.find(event => event.start);
    assert.ok(start.args.some((arg: string) => /^--socket=\d+$/.test(arg)));
    assert.ok(start.args.includes('--launcher.suppressErrors'));
    assert.deepEqual(events.filter(event => event.method).map(event => event.method), [
      'initialize', 'initialized', 'adtLs/destinations/initializeService', 'adtLs/destinations/syncDestinationsOnStartup',
      'adtLs/destinations/ensureLoggedOn', 'textDocument/didOpen', 'textDocument/didChange', 'textDocument/definition', 'textDocument/didClose',
    ]);
    const byMethod = (method: string) => events.find(event => event.method === method).params;
    assert.equal(byMethod('initialize').clientInfo.name, 'claude-code-abap');
    assert.deepEqual(byMethod('initialize').initializationOptions.userAgentInfos, [{ name: 'ClaudeCodeABAP', version: '0.1.0' }]);
    assert.deepEqual(byMethod('adtLs/destinations/initializeService'), { destinationsStorePath: null });
    assert.equal(byMethod('adtLs/destinations/ensureLoggedOn'), 'DEST');
    assert.deepEqual(byMethod('textDocument/didOpen'), { textDocument: { uri: URI, languageId: 'abap', version: 1, text: 'CLASS zcl_demo.\n' } });
    assert.deepEqual(byMethod('textDocument/didChange'), { textDocument: { uri: URI, version: 2 }, contentChanges: [{ text: 'CLASS zcl_demo.\n' }] });
    assert.deepEqual(byMethod('textDocument/definition'), { textDocument: { uri: URI }, position: { line: 3, character: 7 } });
    assert.deepEqual(byMethod('textDocument/didClose'), { textDocument: { uri: URI } });

    const status = (await sidecar.send({ op: 'status' })).result;
    assert.equal(status.started, true);
    assert.deepEqual(status.serverInfo, { name: 'fake-adt', version: '1' });
    assert.equal(status.binary, fake);
    assert.match(status.instance, /[\\/]adt[\\/]adt-[A-Za-z0-9]+$/);
    await access(resolve(status.instance, 'server.log'));
  });
});

test('hover on abap primes semantic tokens first; jsonc hover and other methods behave', async () => {
  await withSidecar({}, async sidecar => {
    const hover = await sidecar.send(definition({ method: 'textDocument/hover' }));
    assert.deepEqual(hover.result, { contents: 'hover text' });
    let methods = (await sidecar.fakeEventsUntil(list => list.some(event => event.method === 'textDocument/didClose'))).filter(event => event.method).map(event => event.method);
    assert.deepEqual(methods.slice(-5), ['textDocument/didOpen', 'textDocument/didChange', 'textDocument/semanticTokens/full', 'textDocument/hover', 'textDocument/didClose']);

    const before = (await sidecar.fakeEvents()).length;
    const closes = (list: any[]) => list.filter(event => event.method === 'textDocument/didClose').length;
    const closesBefore = closes(await sidecar.fakeEvents());
    const jsonc = await sidecar.send(definition({ uri: 'abap:/repotree-v1/DEST/x.json', method: 'textDocument/hover', languageId: 'jsonc' }));
    assert.deepEqual(jsonc.result, { contents: 'hover text' });
    methods = (await sidecar.fakeEventsUntil(list => closes(list) > closesBefore)).slice(before).map(event => event.method);
    assert.deepEqual(methods, ['textDocument/didOpen', 'textDocument/didChange', 'textDocument/hover', 'textDocument/didClose']);

    const references = await sidecar.send(definition({ method: 'textDocument/references' }));
    assert.deepEqual(references.result, [{ uri: URI, includeDeclaration: true }]);

    const symbols = await sidecar.send({ op: 'lsp', uri: URI, method: 'textDocument/documentSymbol', content: 'x', languageId: 'abap' });
    assert.deepEqual(symbols.result, [{ name: 'SYM', position: null }]);

    const bad = await sidecar.send({ op: 'lsp', uri: URI, method: 'textDocument/rename', content: 'x', languageId: 'abap', position: { line: 0, character: 0 } });
    assert.match(bad.error!, /Unsupported LSP method/);
  });
});

test('run sends the bare URI to adtLs/run/runApplication', async () => {
  await withSidecar({}, async sidecar => {
    const reply = await sidecar.send({ op: 'run', uri: URI });
    assert.deepEqual(reply.result, `console output for ${URI}`);
    const run = (await sidecar.fakeEvents()).find(event => event.method === 'adtLs/run/runApplication');
    assert.equal(run.params, URI);
  });
});

test('requests are processed one at a time in arrival order', async () => {
  await withSidecar({}, async sidecar => {
    const replies = await Promise.all([
      sidecar.send(definition({ position: { line: 1, character: 1 } })),
      sidecar.send({ op: 'status' }),
      sidecar.send(definition({ position: { line: 2, character: 2 } })),
    ]);
    assert.deepEqual(replies.map(reply => reply.id), [1, 2, 3]);
    assert.deepEqual(sidecar.lines.map(line => JSON.parse(line).id), [1, 2, 3]);
    assert.equal(replies[1].result.started, true); // the first request had already started ADT
  });
});

test('legacy ADT without syncDestinationsOnStartup falls back to createProject', async () => {
  await withSidecar({ ABAP_TEST_LEGACY: '1' }, async sidecar => {
    const reply = await sidecar.send(definition());
    assert.equal(reply.error, undefined);
    const events = (await sidecar.fakeEvents()).filter(event => event.method);
    assert.ok(events.some(event => event.method === 'adtLs/destinations/createProject' && event.params === 'DEST'));
  });
});

test('configuration dir is copied and SNC_LIB is passed on as SNC_LIB and SNC_LIB_64', async () => {
  const config = await mkdtemp(resolve(tmpdir(), 'claude-code-abap-config-'));
  await writeFile(resolve(config, 'config.ini'), 'osgi.bundles=x\n');
  try {
    await withSidecar({ ADT_LS_CONFIGURATION: config, SNC_LIB: '/opt/snc/libsapcrypto.dylib' }, async sidecar => {
      await sidecar.send(definition());
      const start = (await sidecar.fakeEvents()).find(event => event.start);
      const target = start.args[start.args.indexOf('-configuration') + 1];
      assert.equal(await readFile(resolve(target, 'config.ini'), 'utf8'), 'osgi.bundles=x\n');
      assert.deepEqual(start.env, { SNC_LIB: '/opt/snc/libsapcrypto.dylib', SNC_LIB_64: '/opt/snc/libsapcrypto.dylib' });
    });
  } finally { await rm(config, { recursive: true, force: true }); }
});

test('replies with an error naming server.log when ADT exits, and retries on the next request', async () => {
  await withSidecar({ ABAP_TEST_EXIT: '1' }, async sidecar => {
    const first = await sidecar.send(definition());
    assert.match(first.error!, /ADT exited/);
    assert.match(first.error!, /server\.log/);
    const second = await sidecar.send({ op: 'run', uri: URI });
    assert.match(second.error!, /server\.log/);
    assert.equal((await sidecar.send({ op: 'status' })).result.started, false);
    assert.equal(await sidecar.finish(), 0);
  });
});

test('a destination that does not log on is an error and is cleaned up', async () => {
  await withSidecar({ ABAP_TEST_LOGON: 'failed' }, async sidecar => {
    const reply = await sidecar.send(definition());
    assert.match(reply.error!, /Destination login failed/);
    assert.match(reply.error!, /server\.log/);
    assert.equal((await sidecar.send({ op: 'status' })).result.started, false);
  });
});

test('missing ABAP_DESTINATION is reported per request', async () => {
  await withSidecar({ ABAP_DESTINATION: '' }, async sidecar => {
    const reply = await sidecar.send(definition());
    assert.match(reply.error!, /ABAP_DESTINATION/);
  });
});

test('stdin end shuts ADT down gracefully and exits 0 without stdout/stderr noise', async () => {
  await withSidecar({}, async sidecar => {
    await sidecar.send(definition());
    assert.equal(await sidecar.finish(), 0);
    const methods = (await sidecar.fakeEvents()).filter(event => event.method).map(event => event.method);
    assert.deepEqual(methods.slice(-2), ['shutdown', 'exit']);
    assert.equal(sidecar.lines.length, 1);
    assert.equal(sidecar.stderr, '');
  });
});

test('SIGTERM also shuts ADT down and exits 0', async () => {
  await withSidecar({}, async sidecar => {
    await sidecar.send(definition());
    sidecar.child.kill('SIGTERM');
    assert.equal(await sidecar.exit, 0);
    const methods = (await sidecar.fakeEvents()).filter(event => event.method).map(event => event.method);
    assert.deepEqual(methods.slice(-2), ['shutdown', 'exit']);
  });
});

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

test('a clean stdin-end shutdown removes the instance folder', async () => {
  await withSidecar({}, async sidecar => {
    await sidecar.send(definition());
    const instance = (await sidecar.send({ op: 'status' })).result.instance as string;
    assert.ok(await exists(resolve(instance, 'server.log')));
    assert.equal(await sidecar.finish(), 0);
    assert.equal(await exists(instance), false);
    assert.equal(await exists(resolve(sidecar.data, 'adt')), true);
    assert.equal(sidecar.stderr, '');
  });
});

test('SIGTERM shutdown removes the instance folder', async () => {
  await withSidecar({}, async sidecar => {
    await sidecar.send(definition());
    const instance = (await sidecar.send({ op: 'status' })).result.instance as string;
    sidecar.child.kill('SIGTERM');
    assert.equal(await sidecar.exit, 0);
    assert.equal(await exists(instance), false);
  });
});

test('a failed start keeps the instance folder that the error names', async () => {
  await withSidecar({ ABAP_TEST_EXIT: '1' }, async sidecar => {
    const reply = await sidecar.send(definition());
    const serverLog = /see (\S+server\.log)/.exec(reply.error!)?.[1];
    assert.ok(serverLog, reply.error);
    assert.equal(await sidecar.finish(), 0);
    assert.ok(await exists(serverLog), 'server.log must survive a failed start');
    assert.match(await readFile(resolve(serverLog, '..', 'sidecar.log'), 'utf8'), /start failed/);
  });
});

test('a failed logon keeps the instance folder', async () => {
  await withSidecar({ ABAP_TEST_LOGON: 'failed' }, async sidecar => {
    const reply = await sidecar.send(definition());
    const serverLog = /see (\S+server\.log)/.exec(reply.error!)?.[1];
    assert.ok(serverLog, reply.error);
    assert.equal(await sidecar.finish(), 0);
    assert.ok(await exists(serverLog));
  });
});

test('starting an instance removes adt-* folders older than 24 hours and keeps fresh and unrelated ones', async () => {
  await withSidecar({}, async sidecar => {
    const adt = resolve(sidecar.data, 'adt');
    const old = resolve(adt, 'adt-old');
    const fresh = resolve(adt, 'adt-fresh');
    const other = resolve(adt, 'other-old');
    const busy = resolve(adt, 'adt-busy');
    for (const folder of [old, fresh, other, busy]) await mkdir(resolve(folder, 'workspace'), { recursive: true });
    await writeFile(resolve(old, 'server.log'), 'x');
    await writeFile(resolve(busy, 'server.log'), 'still written to');
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    for (const folder of [old, other, busy]) await utimes(folder, longAgo, longAgo);
    await utimes(resolve(old, 'server.log'), longAgo, longAgo);
    const recently = new Date(Date.now() - 60 * 60 * 1000);
    await utimes(fresh, recently, recently);

    await sidecar.send(definition());
    assert.equal(await exists(old), false);
    assert.equal(await exists(fresh), true);
    assert.equal(await exists(other), true);
    assert.equal(await exists(busy), true, 'a folder whose logs are recent may belong to a live sidecar');
    const instance = (await sidecar.send({ op: 'status' })).result.instance as string;
    assert.equal(await exists(instance), true);
    assert.equal(await sidecar.finish(), 0);
    assert.equal(await exists(instance), false);
    assert.equal(await exists(fresh), true);
  });
});

test('the root sidecar.log is truncated at startup when it exceeds 1 MiB', async () => {
  await withSidecar({}, async sidecar => {
    const adt = resolve(sidecar.data, 'adt');
    await mkdir(adt, { recursive: true });
    await writeFile(resolve(adt, 'sidecar.log'), 'x'.repeat(1024 * 1024 + 1));
    await sidecar.send(definition());
    assert.ok((await stat(resolve(adt, 'sidecar.log'))).size < 1024);
    assert.equal(await sidecar.finish(), 0);
    assert.equal(sidecar.stderr, '');
  });
});

test('findSncLib prefers SNC_LIB, then SNC_LIB_64, then the first installed default', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'claude-code-abap-snc-'));
  const installed = resolve(dir, 'libsapcrypto.dylib');
  await writeFile(installed, '');
  try {
    assert.equal(await findSncLib({ SNC_LIB: '/a.dylib', SNC_LIB_64: '/b.dylib' }, [installed]), '/a.dylib');
    assert.equal(await findSncLib({ SNC_LIB_64: '/b.dylib' }, [installed]), '/b.dylib');
    assert.equal(await findSncLib({}, [resolve(dir, 'missing.dylib'), installed]), installed);
    assert.equal(await findSncLib({}, [resolve(dir, 'missing.dylib')]), undefined);
    assert.equal(await findSncLib({ SNC_LIB: '' }, []), undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
