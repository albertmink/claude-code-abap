// The built-in tools on abap: paths, and the mod's own tools (search, run, destination, transport).
import type { EngineInterface, On } from 'claude-code';
import { isRemotePath } from '../core/uri.ts';
import { isCanonicalPath, writeTarget, requireDeclared } from '../core/create.ts';
import { destinationOfUri } from '../core/destinations.ts';
import { toolGuidance, lifecycleGuidance } from '../core/guidance.ts';
import { type Session, read, grep, glob, edit, lsp, search, run, write, newTransport } from '../operations.ts';
import type { ModState } from './state.ts';
import { adopt, bind } from './destination.ts';
import { currentSession } from './session.ts';
import { saveKept } from './kept.ts';
import { unreachable } from './contract.ts';

// Every tool the mod answers on abap: paths. `at` says where: at tool.call, ahead of the permission
// check (the built-ins validate a local file before tool.run, and search is read-only), or at tool.run,
// after it (run executes code, Write creates or overwrites objects). `labelled` rows get the short abap: label (render.ts).
// The validator lets $ reach only top-level functions called by name, so dispatch() is a switch over
// these keys; the compiler holds it to the table.
export const REMOTE_TOOLS = {
  Read: { at: 'tool.call', labelled: true },
  Grep: { at: 'tool.call', labelled: true },
  Glob: { at: 'tool.call', labelled: true },
  Edit: { at: 'tool.call', labelled: true },
  LSP: { at: 'tool.call', labelled: true },
  mcp__abap__search: { at: 'tool.call', labelled: false },
  mcp__abap__run: { at: 'tool.run', labelled: true },
  Write: { at: 'tool.run', labelled: true },
} as const satisfies Record<string, { at: 'tool.call' | 'tool.run'; labelled: boolean }>;
type RemoteTool = keyof typeof REMOTE_TOOLS;
const isRemoteTool = (tool: unknown): tool is RemoteTool => typeof tool === 'string' && Object.hasOwn(REMOTE_TOOLS, tool);

async function dispatch($: EngineInterface, state: ModState, tool: RemoteTool, current: Session, e: Readonly<Record<string, unknown>> & { tool: string }, signal?: AbortSignal) {
  switch (tool) {
    case 'Read': return read($, current, e);
    case 'Grep': return grep($, current, e, signal);
    case 'Glob': return glob($, current, e);
    case 'Edit': return withFindings(state, e, await edit($, current, e));
    case 'Write': return withFindings(state, e, await write($, current, e));
    case 'LSP': return lsp($, current, e, signal);
    case 'mcp__abap__search': return search($, current, e);
    case 'mcp__abap__run': return run($, current, e, signal);
    default: { const unhandled: never = tool; throw new Error(`no handler for ${unhandled}`); }
  }
}

/** A save's syntax-check findings are kept for its result row (render.ts), never passed on. */
function withFindings(state: ModState, e: Readonly<Record<string, unknown>>, answer: Awaited<ReturnType<typeof edit>>) {
  const { findings: found, ...answered } = answer;
  if (found?.length && typeof e.tool_use_id === 'string') state.findings.set(e.tool_use_id, found);
  return answered;
}

// The matchers below must be literals for the validator; a unit test holds them to REMOTE_TOOLS.
export const NATIVE = ['Read', 'Grep', 'Glob', 'Edit', 'LSP'] as const;
// The built-ins whose description carries the abap: guidance: the ones answered at tool.call, and Write.
export const DESCRIBED = ['Read', 'Grep', 'Glob', 'Edit', 'LSP', 'Write'] as const;
export const LABELLED: string[] = (Object.keys(REMOTE_TOOLS) as RemoteTool[]).filter(tool => REMOTE_TOOLS[tool].labelled);

// A native tool call on a remote path; Glob may name abap: in its pattern instead of its path.
const remoteCall = (e: Readonly<Record<string, unknown>>) => isRemotePath(e.file_path ?? e.filePath ?? e.path) || (e.tool === 'Glob' && isRemotePath(e.pattern));

// No global queue: an Edit and a cache miss lock their URI (session.locks), the sidecar takes one request at a
// time, and everything else (cache hits, repository Grep, Glob, search) runs side by side.
async function answer($: EngineInterface, state: ModState, e: Readonly<Record<string, unknown>> & { tool: string }, signal?: AbortSignal) {
  try {
    const tool = e.tool;
    if (!isRemoteTool(tool)) throw new Error('the mod has no handler for this tool');
    await adopt($, state, destinationOfUri(e.file_path ?? e.filePath ?? e.path ?? e.uri));
    const answered = await dispatch($, state, tool, await currentSession($, state), e, signal);
    // An Edit adds to the inactive set and a Read can clear it: keep it for a reload or a resume.
    await saveKept($, state);
    return answered;
  } catch (error) {
    // Never fall back to the local tool for a remote path. When the ADT MCP server isn't reachable at all (most often
    // a name /mcp doesn't list), say what to set rather than the server's raw error; asked only once a call failed.
    const problem = await unreachable($, state).catch(() => undefined);
    return { deny: `Remote ABAP ${e.tool} failed: ${problem ?? (error as Error).message}` };
  }
}

export function registerTools(on: On, state: ModState) {
  on('tool.describe', { tool: ['Read', 'Grep', 'Glob', 'Edit', 'LSP', 'Write'] }, async ($, e, next) => {
    const description = await next(e);
    const extra = e.tool === 'Edit' || e.tool === 'Write' ? `\n${lifecycleGuidance}` : '';
    return { ...description, description: `${description.description}\n\n${toolGuidance[e.tool]}${extra}` };
  });

  on('tool.call', { tool: NATIVE }, async ($, e, next) => {
    if (!remoteCall(e)) return next(e);
    return answer($, state, e, next.signal);
  }).catch(($, e, next) => remoteCall(e)
    ? { deny: 'The remote ABAP request was interrupted. If it was an Edit, Read the lines to see whether it saved before trying again.' }
    : next(e));

  on('tool.call', { tool: 'mcp__abap__destination' }, async ($, e) => {
    try { return { result: `Bound to ${await bind($, state, String(e.destination ?? '').trim())}. Read, Grep, Edit and LSP on abap: paths now use it.` }; }
    catch (error) { return { deny: (error as Error).message }; }
  });

  // Read-only search is answered ahead of the permission check, so plan mode and default mode run it
  // without a prompt. Remote Read, Grep, Glob, Edit and LSP are answered at tool.call too, because the
  // built-in tools validate a local file before tool.run; permission rules do not apply to them (F1).
  on('tool.call', { tool: 'mcp__abap__search' }, async ($, e) => answer($, state, e))
    .catch(() => ({ deny: 'The search was interrupted.' }));

  // A class run executes code with side effects: it is answered at tool.run, after the permission
  // check, so plan mode refuses it and default mode asks first.
  on('tool.run', { tool: 'mcp__abap__run' }, async ($, e, next) => answer($, state, e, next.signal))
    .catch(() => ({ deny: 'The run was interrupted; its outcome is uncertain. Do not retry automatically.' }));

  // Write on abap: creates or overwrites an object, so it is answered at tool.run, after the permission check: plan
  // mode refuses it, default mode asks, and Write(abap:*) rules apply. Here, ahead of the prompt, only a path or content
  // that can never work is refused; everything else goes on to the check (and the built-in's validation of a new file).
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    if (!isRemotePath(e.file_path)) return next(e);
    if (!isCanonicalPath(e.file_path)) {
      try {
        const wanted = writeTarget(e.file_path);
        requireDeclared(typeof e.content === 'string' ? e.content : '', wanted.name, wanted.type);
      } catch (error) { return { deny: `Remote ABAP Write refused: ${(error as Error).message}` }; }
    }
    return next(e);
  });

  on('tool.run', { tool: 'Write' }, async ($, e, next) => {
    if (!isRemotePath(e.file_path)) return next(e);
    return answer($, state, e, next.signal);
  }).catch(($, e, next) => isRemotePath(e.file_path)
    ? { deny: `The remote ABAP Write was interrupted; whether the object was created or saved is uncertain. Read abap:${String(e.file_path).split('/').at(-1)} before trying again; do not retry automatically.` }
    : next(e));

  // mcp__abap__transport { transport } sets the session's request for Edit and Write saves; read-only towards SAP, it is
  // answered here. { description, path } creates a request, which changes SAP: it goes on to the permission check.
  on('tool.call', { tool: 'mcp__abap__transport' }, async ($, e, next) => {
    const input: Readonly<Record<string, unknown>> = e;
    if (input.description !== undefined) return next(e);
    if (typeof input.transport !== 'string') return { deny: 'Pass transport (a request number the user chose, or "" to clear it), or description and path to create a request.' };
    const number = input.transport.trim().toUpperCase();
    if (number && !/^[A-Z0-9]{3}K[0-9A-Z]{6}$/.test(number)) return { deny: `"${input.transport}" is not a transport request number (like A4HK900123).` };
    setTransport(state, number || undefined);
    return { result: number ? `Edit and Write now record changes in ${number}.` : 'No transport request is set; Write into a transportable package will ask for one.' };
  });

  on('tool.run', { tool: 'mcp__abap__transport' }, async ($, e) => {
    try {
      const number = await newTransport($, await currentSession($, state), e);
      setTransport(state, number);
      return { result: `Created transport request ${number}; Edit and Write now record changes in it. Repeat the Write.` };
    } catch (error) { return { deny: `Creating the transport request failed: ${(error as Error).message}` }; }
  }).catch(() => ({ deny: 'Creating the transport request was interrupted; it may exist. Ask the user before trying again.' }));
}

/** The session's transport request, for this load: the running session's config and the next session's options. */
function setTransport(state: ModState, number: string | undefined) {
  state.options = { ...state.options, transportNumber: number ?? '' };
  if (state.session) state.session.config.transportNumber = number;
}
