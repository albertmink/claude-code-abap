// ADT language-server sidecar. Started by the mod as `node sidecar/main.ts`.
// stdin: newline-delimited JSON requests, handled one at a time in arrival order.
// stdout: one JSON line per reply. Nothing else is ever written to stdout or stderr.
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, copyFile, readdir, lstat, rm } from 'node:fs/promises';
import { appendFileSync, mkdirSync, createWriteStream, statSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { LspConnection } from './lsp-connection.ts';
import { discoverAdt, findSncLib } from './discover.ts';

const STARTUP_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 120_000;
// One type-filtered source search across a test system took 102 s (2026-12-21); the mod's own deadline is 5 min.
const SEARCH_TIMEOUT_MS = 270_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const STALE_INSTANCE_MS = 24 * 60 * 60 * 1000;
const MAX_ROOT_LOG_BYTES = 1024 * 1024;
const LSP_METHODS = new Set(['textDocument/definition', 'textDocument/hover', 'textDocument/references', 'textDocument/documentSymbol']);

type Backend = {
  call: (method: string, params?: unknown, timeoutMs?: number) => Promise<any>;
  notify: (method: string, params?: unknown) => void;
  close: () => Promise<void>;
  isDead: () => boolean;
  serverInfo: unknown;
  binary: string;
  instance: string;
  logPath: string;
};

const dataRoot = process.env.CLAUDE_PLUGIN_DATA || tmpdir();
const adtRoot = resolve(dataRoot, 'adt');
const rootLogFile = resolve(adtRoot, 'sidecar.log');

let logFile = rootLogFile;
function log(message: string): void {
  try { appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 }); }
  catch {
    try { mkdirSync(dirname(logFile), { recursive: true }); appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 }); } catch { /* logging must never fail the sidecar */ }
  }
}

function reply(message: object): void {
  try { process.stdout.write(`${JSON.stringify(message)}\n`); } catch (error) { log(`stdout write failed: ${(error as Error).message}`); }
}

const errorMessage = (error: unknown): string => (error as Error)?.message ?? String(error);

let backend: Backend | null = null;
let starting: Promise<Backend> | null = null;
// Closes whichever ADT process is currently being started or running; used by shutdown.
let activeClose: (() => Promise<void>) | null = null;
let shuttingDown = false;

async function finishesWithin(promise: Promise<unknown>, milliseconds: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([promise.then(() => true), new Promise<boolean>(done => { timer = setTimeout(() => done(false), milliseconds); })]);
  } finally { clearTimeout(timer); }
}

// Best-effort housekeeping at the start of a new instance: caps the root log and removes instance folders
// left behind by earlier sidecars. Age is judged by the newest of the folder and its logs, so a folder a
// live sidecar is still writing to is not touched. Never throws.
async function cleanupOldInstances(current: string): Promise<void> {
  try {
    if (statSync(rootLogFile).size > MAX_ROOT_LOG_BYTES) truncateSync(rootLogFile, 0);
  } catch { /* no root log yet */ }
  try {
    const cutoff = Date.now() - STALE_INSTANCE_MS;
    for (const entry of await readdir(adtRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('adt-')) continue;
      const folder = resolve(adtRoot, entry.name);
      if (folder === current) continue;
      try {
        let newest = (await lstat(folder)).mtimeMs;
        for (const name of ['server.log', 'sidecar.log']) {
          newest = Math.max(newest, (await lstat(resolve(folder, name)).catch(() => null))?.mtimeMs ?? 0);
        }
        if (newest >= cutoff) continue;
        await rm(folder, { recursive: true, force: true });
        log(`removed stale instance ${folder}`);
      } catch (error) { log(`could not remove stale instance ${folder}: ${errorMessage(error)}`); }
    }
  } catch (error) { log(`instance cleanup failed: ${errorMessage(error)}`); }
}

// Starts a private ADT language server and performs the destination handshake.
async function startAdt(): Promise<Backend> {
  const destination = process.env.ABAP_DESTINATION;
  if (!destination) throw new Error('ABAP_DESTINATION is not set');
  let binary = process.env.ADT_LS_BIN || undefined;
  let configuration = binary ? process.env.ADT_LS_CONFIGURATION || undefined : undefined;
  if (!binary) {
    const discovered = await discoverAdt();
    if (!discovered) throw new Error('No ADT executable found. Install the SAP ADT VS Code extension, or set ADT_LS_BIN.');
    binary = discovered.binary;
    configuration = discovered.configuration;
  }
  await mkdir(adtRoot, { recursive: true });
  const instance = await mkdtemp(resolve(adtRoot, 'adt-'));
  await cleanupOldInstances(instance);
  logFile = resolve(instance, 'sidecar.log');
  const serverLog = resolve(instance, 'server.log');
  log(`starting ${binary} for destination ${destination}`);

  const args = ['--launcher.suppressErrors', '-data', resolve(instance, 'workspace')];
  if (configuration) {
    const target = resolve(instance, 'configuration');
    await mkdir(target);
    await copyFile(resolve(configuration, 'config.ini'), resolve(target, 'config.ini'));
    args.push('-configuration', target);
  }
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  args.push(`--socket=${(listener.address() as { port: number }).port}`);

  const env: NodeJS.ProcessEnv = { ...process.env };
  const sncLib = await findSncLib(process.env);
  if (sncLib) {
    env.SNC_LIB = sncLib; env.SNC_LIB_64 = sncLib;
    log(`SNC library ${sncLib}${process.env.SNC_LIB || process.env.SNC_LIB_64 ? '' : ' (default; SNC_LIB was not set)'}`);
  }
  const log$ = createWriteStream(serverLog, { mode: 0o600 });
  const child = spawn(binary, args, { cwd: dirname(binary), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log$, { end: false });
  child.stderr.pipe(log$, { end: false });

  let socket: Socket | undefined;
  let connection: LspConnection | undefined;
  let closing: Promise<void> | undefined;
  let spawnFailed = false;
  let dead = false;
  let failed = false;
  const exited = new Promise<void>(done => {
    child.once('exit', () => { dead = true; done(); });
    child.once('error', () => { spawnFailed = true; dead = true; done(); });
  });
  const killOnExit = (): void => { child.kill('SIGTERM'); };
  process.once('exit', killOnExit);
  const close = (): Promise<void> => closing ??= (async () => {
    // Keep the folder (it holds server.log) when the start failed or ADT went away on its own.
    const keepInstance = failed || dead || !!connection?.closed;
    listener.close();
    if (connection && !connection.closed && !dead) {
      try {
        await connection.request('shutdown', undefined, SHUTDOWN_TIMEOUT_MS);
        connection.notify('exit');
      } catch { /* process may already be gone */ }
    }
    connection?.dispose();
    socket?.destroy();
    if (!spawnFailed && child.exitCode === null && child.signalCode === null && !await finishesWithin(exited, SHUTDOWN_TIMEOUT_MS)) {
      child.kill('SIGTERM');
      if (!await finishesWithin(exited, 1000)) { child.kill('SIGKILL'); await exited; }
    }
    process.removeListener('exit', killOnExit);
    await new Promise<void>(done => log$.end(done));
    if (activeClose === close) activeClose = null;
    log(keepInstance ? `adt closed; kept ${instance}` : 'adt closed');
    if (!keepInstance) {
      if (logFile === resolve(instance, 'sidecar.log')) logFile = rootLogFile; // logging must not recreate the folder
      await rm(instance, { recursive: true, force: true }).catch(error => log(`could not remove ${instance}: ${errorMessage(error)}`));
    }
  })();
  activeClose = close;

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  const remaining = (): number => Math.max(1000, deadline - Date.now());
  try {
    socket = await new Promise<Socket>((done, reject) => {
      const timer = setTimeout(() => reject(new Error(`ADT startup timeout; see ${serverLog}`)), STARTUP_TIMEOUT_MS);
      listener.once('connection', stream => { clearTimeout(timer); done(stream); });
      child.once('error', error => { clearTimeout(timer); reject(new Error(`ADT could not be started (${errorMessage(error)}); see ${serverLog}`)); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`ADT exited (${code}) before connecting; see ${serverLog}`)); });
    });
    listener.close();
    const conn = connection = new LspConnection(socket);
    conn.onRequest((method, params) => {
      if (method === 'workspace/configuration') return (params?.items ?? []).map(() => null);
      if (['window/workDoneProgress/create', 'client/registerCapability', 'client/unregisterCapability', 'workspace/diagnostic/refresh', 'workspace/semanticTokens/refresh', 'workspace/codeLens/refresh', 'window/showMessageRequest'].includes(method)) return null;
      throw new Error(`Client callback not implemented: ${method}. Configure a working non-interactive destination login.`);
    });
    conn.onNotification(() => {});
    conn.listen();
    const call = (method: string, params?: unknown, timeoutMs?: number): Promise<any> => conn.request(method, params, timeoutMs);
    const notify = (method: string, params?: unknown): void => conn.notify(method, params);

    const initialization = await call('initialize', {
      processId: process.pid,
      clientInfo: { name: 'claude-code-abap', version: '0.1.0' },
      initializationOptions: { userAgentInfos: [{ name: 'ClaudeCodeABAP', version: '0.1.0' }] },
      rootUri: null,
      capabilities: {
        workspace: { configuration: true, diagnostic: { refreshSupport: true } },
        window: { workDoneProgress: true },
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: false },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          definition: { linkSupport: true },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          diagnostic: { dynamicRegistration: false, relatedDocumentSupport: true },
        },
      },
    }, remaining());
    notify('initialized', {});
    await call('adtLs/destinations/initializeService', { destinationsStorePath: null }, remaining());
    try {
      await call('adtLs/destinations/syncDestinationsOnStartup', { workspaceFolderUris: [`abap:/repotree-v1/${destination}`], fileUris: [] }, remaining());
    } catch (error) {
      if ((error as { code?: number }).code !== -32601) throw error;
      // Released 1.2.1 predates the bulk startup method. This creates only a local Eclipse project.
      log('syncDestinationsOnStartup unsupported; falling back to createProject');
      await call('adtLs/destinations/createProject', destination, remaining());
    }
    const login = await call('adtLs/destinations/ensureLoggedOn', destination, remaining());
    if (login?.logonState !== 'connected') throw new Error(`Destination login failed: ${JSON.stringify(login)}`);
    log(`adt ready: ${JSON.stringify(initialization?.serverInfo ?? null)}`);
    return { call, notify, close, isDead: () => dead || conn.closed, serverInfo: initialization?.serverInfo ?? null, binary, instance, logPath: serverLog };
  } catch (error) {
    log(`start failed: ${errorMessage(error)}`);
    failed = true;
    await close();
    const message = errorMessage(error);
    // Make sure the failure always points at the server log.
    throw new Error(message.includes(serverLog) ? message : `${message}; see ${serverLog}`);
  }
}

async function getBackend(): Promise<Backend> {
  if (backend?.isDead()) {
    const stale = backend;
    backend = null;
    log('adt process is gone; restarting');
    await stale.close();
  }
  if (backend) return backend;
  starting ??= startAdt()
    .then(started => backend = started)
    .finally(() => { starting = null; });
  return starting;
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`${name} must be a non-empty string`);
  return value;
}

async function lsp(request: any): Promise<unknown> {
  const uri = requireString(request.uri, 'uri');
  const method = requireString(request.method, 'method');
  if (!LSP_METHODS.has(method)) throw new Error(`Unsupported LSP method: ${method}`);
  if (typeof request.content !== 'string') throw new Error('content must be a string');
  const languageId = request.languageId;
  if (languageId !== 'abap' && languageId !== 'jsonc') throw new Error('languageId must be "abap" or "jsonc"');
  const params: { textDocument: { uri: string }; position?: unknown; context?: unknown } = { textDocument: { uri } };
  if (method !== 'textDocument/documentSymbol') {
    const position = request.position;
    if (!Number.isInteger(position?.line) || !Number.isInteger(position?.character) || position.line < 0 || position.character < 0) {
      throw new Error('position must be a zero-based {line, character}');
    }
    params.position = { line: position.line, character: position.character };
  }
  if (method === 'textDocument/references') params.context = { includeDeclaration: true };

  const adt = await getBackend();
  adt.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text: request.content } });
  try {
    adt.notify('textDocument/didChange', { textDocument: { uri, version: 2 }, contentChanges: [{ text: request.content }] });
    if (method === 'textDocument/hover' && languageId === 'abap') {
      // ADT's ABAP hover only answers for tokens in its per-document cache, which only semantic tokens fill.
      await adt.call('textDocument/semanticTokens/full', { textDocument: { uri } }, REQUEST_TIMEOUT_MS)
        .catch(error => log(`semantic tokens failed: ${errorMessage(error)}`));
    }
    return await adt.call(method, params, REQUEST_TIMEOUT_MS);
  } finally {
    try { adt.notify('textDocument/didClose', { textDocument: { uri } }); }
    catch (error) { log(`didClose failed: ${errorMessage(error)}`); }
  }
}

// ADT's repository source search (the VS Code "Search ABAP Source" command): text, not a regex, with ADT filter
// criteria such as "#type:clas #package:SEOK" in searchProperties. Answers { locations: [{ uri, range }], messages, hasMore }.
async function sourceSearch(request: any): Promise<unknown> {
  const searchString = requireString(request.searchString, 'searchString');
  const maxResults = request.maxResults;
  if (!Number.isSafeInteger(maxResults) || maxResults < 1) throw new Error('maxResults must be a positive whole number');
  if (request.searchProperties !== undefined && typeof request.searchProperties !== 'string') throw new Error('searchProperties must be a string');
  const destination = requireString(process.env.ABAP_DESTINATION, 'ABAP_DESTINATION');
  const adt = await getBackend();
  return adt.call('adtLs/repository/sourceSearch', {
    destination, searchString, maxResults, ...(request.searchProperties ? { searchProperties: request.searchProperties } : {}),
  }, SEARCH_TIMEOUT_MS);
}

async function status(): Promise<unknown> {
  if (backend && !backend.isDead()) return { started: true, serverInfo: backend.serverInfo ?? null, binary: backend.binary, instance: backend.instance };
  let binary: string | null = process.env.ADT_LS_BIN || null;
  if (!binary) binary = (await discoverAdt().catch(() => null))?.binary ?? null;
  return { started: false, serverInfo: null, binary, instance: null };
}

async function handle(request: any): Promise<unknown> {
  switch (request?.op) {
    case 'status': return status();
    case 'lsp': return lsp(request);
    case 'sourceSearch': return sourceSearch(request);
    case 'run': {
      const uri = requireString(request.uri, 'uri');
      const adt = await getBackend();
      // F9 equivalent; bare URI as params, deliberately without a timeout.
      return adt.call('adtLs/run/runApplication', uri);
    }
    default: throw new Error(`Unknown op: ${request?.op}`);
  }
}

async function processLine(line: string): Promise<void> {
  if (!line.trim()) return;
  let request: any;
  try { request = JSON.parse(line); }
  catch { log(`ignoring invalid JSON line: ${line.slice(0, 200)}`); return; }
  const id = request?.id ?? null;
  try {
    const result = await handle(request);
    reply({ id, result: result === undefined ? null : result });
  } catch (error) {
    log(`request ${JSON.stringify(id)} (${request?.op}) failed: ${errorMessage(error)}`);
    reply({ id, error: errorMessage(error) });
  }
}

async function shutdown(): Promise<void> {
  shuttingDown = true;
  const closers = [activeClose?.(), backend?.close()].filter(Boolean) as Promise<void>[];
  await Promise.allSettled(closers);
  backend = null;
}

async function exit(): Promise<never> {
  await new Promise<void>(done => { try { process.stdout.write('', () => done()); } catch { done(); } });
  process.exit(0);
}

process.stdout.on('error', () => {});
process.on('uncaughtException', error => log(`uncaught: ${error.stack ?? error}`));
process.on('unhandledRejection', error => log(`unhandled rejection: ${(error as Error)?.stack ?? error}`));
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(signal, () => { if (!shuttingDown) void shutdown().then(exit); });
}

let queue: Promise<void> = Promise.resolve();
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', line => {
  queue = queue.then(() => shuttingDown ? undefined : processLine(line));
});
lines.on('close', () => {
  if (shuttingDown) return;
  void queue.then(() => shuttingDown ? undefined : shutdown()).then(exit);
});
