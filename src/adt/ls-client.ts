// The mod's side of the ADT LS sidecar: one child held with $.process.open, NDJSON both ways.
// Functions take `$` and are declared with `function`, as the mod validator requires.
import type { EngineInterface, Child } from 'claude-code';
import type { Config } from './source.ts';

export type Sidecar = { token?: Child; buffer: string; nextId: number; queue: Promise<unknown> };

/**
 * How long a language-server request may take before the sidecar is restarted: it catches a hang, not a slow
 * answer. findReferences on a widely used class took 71-77 s on a test system. Only other LSP requests wait meanwhile;
 * Read, Grep and Edit don't. `run` has no deadline.
 */
export const SIDECAR_TIMEOUT_MS = 5 * 60_000;

export type RequestOptions = {
  /** Deadline in milliseconds; absent, none (a class run may take as long as it takes). */
  timeoutMs?: number;
  /** The calling hook's `next.signal`: an interrupted call stops waiting. */
  signal?: AbortSignal;
};

export function newSidecar(): Sidecar {
  return { buffer: '', nextId: 0, queue: Promise.resolve() };
}

async function start($: EngineInterface, config: Config, sidecar: Sidecar): Promise<void> {
  const env: Record<string, string> = { ...(await $.process.hookEnv()), ABAP_DESTINATION: config.destination };
  if (config.adtLsBinary) env.ADT_LS_BIN = config.adtLsBinary;
  if (config.sncLib) env.SNC_LIB = config.sncLib;
  const { token } = await $.process.open({ argv: ['node', `${$.plugin.root}/sidecar/main.ts`], env });
  sidecar.token = token;
  sidecar.buffer = '';
}

/**
 * Send one request and wait for its reply. Requests to one sidecar go one at a time, in call order.
 * Past the deadline, or when the signal aborts, the sidecar is closed and the next request starts a fresh
 * one, so a late reply is never read as another request's.
 */
export function sidecarRequest($: EngineInterface, config: Config, sidecar: Sidecar, request: Record<string, unknown>, options: RequestOptions = {}): Promise<unknown> {
  const work = sidecar.queue.then(() => exchange($, config, sidecar, request, options));
  sidecar.queue = work.then(() => {}, () => {});
  return work;
}

async function exchange($: EngineInterface, config: Config, sidecar: Sidecar, request: Record<string, unknown>, { timeoutMs, signal }: RequestOptions): Promise<unknown> {
  if (signal?.aborted) throw new Error('The request was interrupted before it reached the ADT language server.');
  if (!sidecar.token) await start($, config, sidecar);
  const token = sidecar.token!;
  const id = ++sidecar.nextId;
  await $.process.send({ token, text: JSON.stringify({ id, ...request }) + '\n' });
  const settled = new AbortController();
  let onAbort: (() => void) | undefined;
  const cut = new Promise<never>((_, reject) => {
    if (timeoutMs !== undefined) {
      $.clock.sleep(timeoutMs, { signal: settled.signal }).then(
        () => reject(new Error(`The ADT language server did not answer within ${Math.round(timeoutMs / 60_000)} min; it was restarted. Try again.`)),
        () => { /* settled first */ });
    }
    if (signal) {
      onAbort = () => reject(new Error('The request was interrupted; the ADT language server was restarted.'));
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  const reply = replyTo($, sidecar, token, id);
  reply.catch(() => { /* lost the race: the sidecar is closed below */ });
  try {
    return await Promise.race([reply, cut]);
  } catch (error) {
    // A reply may still be on its way: close this sidecar so the next request reads a fresh one.
    if (sidecar.token === token) await closeSidecar($, sidecar);
    throw error;
  } finally {
    settled.abort();
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

async function replyTo($: EngineInterface, sidecar: Sidecar, token: Child, id: number): Promise<unknown> {
  for (;;) {
    let newline: number;
    while ((newline = sidecar.buffer.indexOf('\n')) >= 0) {
      const line = sidecar.buffer.slice(0, newline);
      sidecar.buffer = sidecar.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      const reply = JSON.parse(line);
      if (reply.id !== id) continue;
      if (reply.error !== undefined) throw new Error(String(reply.error));
      return reply.result;
    }
    const piece = await $.process.read({ token });
    // Closed after a timeout or an abort: what this read brings belongs to no one.
    if (sidecar.token !== token) throw new Error('The ADT language server was restarted.');
    if ('exit' in piece) {
      sidecar.token = undefined;
      throw new Error(`The ADT language server sidecar exited (${JSON.stringify(piece.exit)}). Its logs are under the plugin data folder, adt/.`);
    }
    if ('text' in piece && piece.stream === 'stdout' && typeof piece.text === 'string') sidecar.buffer += piece.text;
  }
}

/** Ends a sidecar that may be stuck: the child and its tree, at once. */
async function closeSidecar($: EngineInterface, sidecar: Sidecar): Promise<void> {
  const token = sidecar.token;
  sidecar.token = undefined;
  sidecar.buffer = '';
  if (token) try { await $.process.close({ token }); } catch { /* already gone */ }
}

export async function stopSidecar($: EngineInterface, sidecar: Sidecar): Promise<void> {
  if (!sidecar.token) return;
  const token = sidecar.token;
  sidecar.token = undefined;
  // Closing stdin lets the sidecar shut ADT down cleanly; the module unload ends the tree otherwise.
  try { await $.process.end({ token }); } catch { /* already gone */ }
}
