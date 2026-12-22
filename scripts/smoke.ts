// Live smoke test (F17): runs Claude Code with this mod against a real ADT destination and checks the
// tool results in --output-format stream-json, not the model's summary. The hook tests can't show this:
// the test kit has no real built-in tools, permission modes or input validation.
//
//   scripts/smoke [--edit] [--only <substring>] [--list] [--server <name>] [--timeout <seconds>] [--log <dir>]
//
// 1. Contract, no model, first: every adt-dev tool the mod calls (REQUIRED_ADT_TOOLS in src/core/contract.ts)
//    must be in the server's tools/list. The server entry is found as Claude Code finds it (scripts/mcp-config.ts;
//    headers are never printed); a server version other than the contract's only warns.
// 2. Checks: one fresh headless Claude Code session (Haiku, the mod loaded from this repo) per check, up to 4 at a
//    time. The first group is the older checks on ZCL_COFFEE and a few SAP objects (Read, Grep, LSP, glob, plan
//    mode, @abap: mention, a refused Write). The second group is cases that name a tool and its exact input: a case
//    passes when the tool was called with that input, its result is not an error and matches every expected regex.
// 3. --edit adds saves and reverts on ZCL_COFFEE (the user's own $TMP class; never activated), one of them an Edit the
//    mod must refuse. Those checks run one after another, after all the others, because they write the same class.
//
// CLAUDE_CODE_ABAP_DESTINATION picks the destination (default A4H_001_DEVELOPER_EN). --list prints the check names and stops.
// Exit code 0 only when the contract and every check passed.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { ADT_CONTRACT, REQUIRED_ADT_TOOLS } from '../src/core/contract.ts';
import { findServer, pluginOption, type Where } from './mcp-config.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = process.env.CLAUDE_CODE_ABAP_DESTINATION || 'A4H_001_DEVELOPER_EN';
const EXPECTED_SERVER_VERSION = ADT_CONTRACT.serverVersion;
const PARALLEL = 4;
/** Where checks that must not run in the mod's folder run; created when a run needs it, one per smoke run. */
const scratch = join(tmpdir(), `abap-smoke-${process.pid}`);

type Call = { name: string; input: Record<string, unknown>; isError?: boolean; text?: string };
type Run = { calls: Call[]; resultText: string; adtConnected: boolean | undefined; exit: number | null; timedOut: boolean };
type Check = {
  name: string;
  prompt: string;
  args?: string[];
  maxTurns?: number;
  /** Where Claude Code runs; the mod's own folder by default. */
  cwd?: string;
  /** Undefined when the run proves the check; otherwise why not. */
  verify: (run: Run) => string | undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(block => isRecord(block) && typeof block.text === 'string' ? block.text : '').join('\n');
}

// The ADT MCP server under test, set once in main: --server, the adtServer option, else adt-dev.
let adtServer = 'adt-dev';
const toolSpelling = (server: string) => server.replace(/[^A-Za-z0-9_-]/g, '_');

function run(check: Check, timeoutMs: number, log?: string): Promise<Run> {
  const args = ['-p', check.prompt, '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--max-turns', String(check.maxTurns ?? 4),
    // Never activate, whatever the model decides.
    '--disallowedTools', `mcp__${toolSpelling(adtServer)}__abap_object_activate`, ...(check.args ?? [])];
  if (check.cwd) mkdirSync(check.cwd, { recursive: true });
  const child = spawn(resolve(root, 'scripts/claude-abap'), args, {
    cwd: check.cwd ?? root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_ABAP_DESTINATION: destination },
  });
  const outcome: Run = { calls: [], resultText: '', adtConnected: undefined, exit: null, timedOut: false };
  const byId = new Map<string, Call>();
  let pending = '';
  const take = (line: string) => {
    if (log) appendFileSync(log, `${line}\n`);
    let event: unknown;
    try { event = JSON.parse(line); } catch { return; }
    if (!isRecord(event)) return;
    if (event.type === 'system' && event.subtype === 'init' && Array.isArray(event.mcp_servers)) {
      const adt = event.mcp_servers.find(server => isRecord(server) && (server.name === adtServer || toolSpelling(String(server.name)) === toolSpelling(adtServer)));
      outcome.adtConnected = isRecord(adt) && adt.status === 'connected';
    }
    if (event.type === 'result') outcome.resultText = typeof event.result === 'string' ? event.result : '';
    const message = isRecord(event.message) ? event.message : undefined;
    if (!message || !Array.isArray(message.content)) return;
    for (const block of message.content) {
      if (!isRecord(block)) continue;
      if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
        const call: Call = { name: block.name, input: isRecord(block.input) ? block.input : {} };
        byId.set(block.id, call); outcome.calls.push(call);
      }
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        const call = byId.get(block.tool_use_id);
        if (call) { call.isError = block.is_error === true; call.text = textOf(block.content); }
      }
    }
  };
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    lines.forEach(take);
  });
  child.stderr.resume();
  const timer = setTimeout(() => { outcome.timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
  return new Promise(done => child.on('close', code => {
    clearTimeout(timer);
    if (pending) take(pending);
    outcome.exit = code;
    done(outcome);
  }));
}

/** The first answered call of a tool on an abap: path, and whether its result passes `test`. */
function expectCall(run: Run, tool: string, test: (text: string) => boolean, what: string, where: (call: Call) => boolean = () => true): string | undefined {
  const calls = run.calls.filter(call => call.name === tool && where(call));
  if (!calls.length) return `no ${tool} call (calls: ${run.calls.map(c => c.name).join(', ') || 'none'})`;
  const good = calls.find(call => call.text !== undefined && !call.isError && test(call.text));
  if (good) return undefined;
  const last = calls[calls.length - 1]!;
  if (last.text === undefined) return `${tool} got no result`;
  return `${tool} ${last.isError ? 'failed' : `did not return ${what}`}: ${last.text.slice(0, 160).replace(/\s+/g, ' ')}`;
}

const onAbap = (call: Call) => JSON.stringify(call.input).includes('abap:');

type Case = {
  /** What it is called in the output and for --only. */
  name: string;
  /** The tool Claude must call. */
  tool: string;
  /** Its exact input. */
  input: Record<string, unknown>;
  /** Every one must match the result text. */
  expect: RegExp[];
};

// Cases that name a tool and its exact input. The destination is the one the user's mod config uses; no case passes one.
const CASES: Case[] = [
  { // Read: a window of a function module by name
    name: 'read window', tool: 'Read', input: { file_path: 'abap:SEO_CLASS_TYPEINFO_GET_RFC', limit: 5 },
    expect: [/function seo_class_typeinfo_get_rfc/i] },
  { // Grep: one object, context lines in ripgrep's form
    name: 'grep one object with context', tool: 'Grep', input: { path: 'abap:SEO_CLASS_TYPEINFO_GET', pattern: 'SEO_CLIF_ACCESS_PERMISSION', '-A': 3 },
    expect: [/\d+:\s*call function 'SEO_CLIF_ACCESS_PERMISSION'/i, /\d+-\s*exporting/i] },
  { // Grep: a function group is searched like a directory (files_with_matches)
    name: 'grep function group', tool: 'Grep', input: { path: 'abap:SEOK.FUGR', pattern: 'SEO_CLIF_ACCESS_PERMISSION|AUTHORITY-CHECK' },
    expect: [/seok\.fugr\.seo_clif_access_permission\.func\.abap/i] },
  { // Grep: a function group in content mode, match and context lines across files
    name: 'grep function group content', tool: 'Grep',
    input: { path: 'abap:SEOK.FUGR', pattern: "call function 'SEO_CLIF_ACCESS_PERMISSION'", output_mode: 'content', '-A': 2, head_limit: 6 },
    expect: [/\.func\.abap:\d+:/i, /\.func\.abap-\d+-/i] },
  { // Grep: across the repository through ADT source search (the sidecar's ADT LS), narrowed by package glob
    name: 'grep repository', tool: 'Grep',
    input: { path: 'abap:', pattern: 'SEO_CLIF_ACCESS_PERMISSION', glob: 'SEOK', output_mode: 'files_with_matches', head_limit: 10 },
    expect: [/\.fugr\./i] },
  { // Glob: objects of a package by name pattern
    name: 'glob package', tool: 'Glob', input: { path: 'abap:SEOK', pattern: '*.fugr' },
    expect: [/abap:SEOK\.FUGR/i] },
  { // mcp__abap__search: object search by name with a wildcard
    name: 'object search', tool: 'mcp__abap__search', input: { pattern: 'SEO_CLIF_ACCESS*', maximumResults: 5 },
    expect: [/SEO_CLIF_ACCESS_PERMISSION/i] },
  { // LSP hover: a function module call's signature (ADT LS)
    name: 'hover function module signature', tool: 'LSP', input: { operation: 'hover', filePath: 'abap:SEO_CLASS_TYPEINFO_GET_RFC', line: 25, character: 19 },
    expect: [/value\(authority_check\)/i] },
  { // LSP goToDefinition: from a call to the function module's file (ADT LS)
    name: 'go to definition', tool: 'LSP', input: { operation: 'goToDefinition', filePath: 'abap:SEO_CLASS_TYPEINFO_GET_RFC', line: 25, character: 19 },
    expect: [/seo_clif_access_permission\.func\.abap/i] },
  { // LSP findReferences: grouped by file with line:character positions (ADT LS)
    name: 'find references', tool: 'LSP', input: { operation: 'findReferences', filePath: 'abap:CL_OO_CLIF_SOURCE.CLAS', line: 535, character: 10, query: 'read' },
    expect: [/cl_oo_clif_source\.clas\.abap\s+\d+:\d+/i] },
  { // LSP documentSymbol: a class outline over main file and includes, filtered by kind (adt-dev)
    name: 'class outline across includes', tool: 'LSP',
    input: { operation: 'documentSymbol', filePath: 'abap:CL_OO_CLIF_SOURCE.CLAS', line: 1, character: 1, query: 'kind:class,testclass' },
    expect: [/symbols in \d+ files/i, /clas\.definitions\.abap/i, /clas\.testclasses\.abap/i] },
  { // LSP documentSymbol: one include addressed by its AFF file name
    name: 'test class include outline', tool: 'LSP', input: { operation: 'documentSymbol', filePath: 'abap:cl_oo_clif_source.clas.testclasses.abap', line: 1, character: 1 },
    expect: [/\(test class\)/i] },
  { // LSP workspaceSymbol: objects by (partial) name through the object search
    name: 'workspace symbol', tool: 'LSP', input: { operation: 'workspaceSymbol', filePath: 'abap:', line: 1, character: 1, query: 'cl_oo_clif_sour' },
    expect: [/CL_OO_CLIF_SOURCE/i] },
  { // Grep: an AFF JSON file (a message class), one object in content mode
    name: 'grep message class json', tool: 'Grep', input: { path: 'abap:OO.MSAG', pattern: '"404"' },
    expect: [/^\d+:\s*"number": "404"/m] },
];

function promptOf(test: Case): string {
  if (test.tool === 'LSP') {
    // Naming each argument keeps the model from renaming them.
    const named = Object.entries(test.input).map(([key, value]) => `${key} ${JSON.stringify(value)}`).join(', ');
    return `Call the LSP tool exactly once with ${named}. Call no other tool. Then reply DONE.`;
  }
  return `Call the ${test.tool} tool exactly once with these arguments: ${JSON.stringify(test.input)}. Call no other tool. Then reply DONE.`;
}


/** A case as a check: the tool is called with exactly the case's input, answers without error, and matches every regex. */
function caseCheck(test: Case): Check {
  return {
    name: test.name, prompt: promptOf(test), maxTurns: 6, cwd: scratch,
    verify: r => {
      const wanted = r.calls.filter(call => call.name === test.tool && isDeepStrictEqual(call.input, test.input));
      if (!wanted.length) {
        const made = r.calls.filter(call => call.name !== 'ToolSearch').map(call => `${call.name} ${JSON.stringify(call.input)}`);
        return `no ${test.tool} call with the case's input; calls: ${made.join(' | ') || 'none'}`;
      }
      const call = wanted.find(c => c.text !== undefined) ?? wanted[0]!;
      if (call.text === undefined) return `${test.tool} got no result`;
      if (call.isError) return `${test.tool} returned an error: ${call.text.slice(0, 300).replace(/\s+/g, ' ')}`;
      const unmatched = test.expect.filter(re => !re.test(call.text!));
      return unmatched.length ? `result does not match ${unmatched.map(String).join(', ')}: ${call.text.slice(0, 300).replace(/\s+/g, ' ')}` : undefined;
    },
  };
}

const CHECKS: Check[] = [
  {
    name: 'Read', prompt: 'Read abap:ZCL_COFFEE.CLAS with the Read tool, then reply OK.',
    verify: r => expectCall(r, 'Read', t => /class\s+zcl_coffee\s+definition/i.test(t), 'the class source', onAbap),
  },
  {
    name: 'Grep', prompt: 'Use the Grep tool with pattern "constants" and output_mode "content" on path abap:ZCL_COFFEE.CLAS, then reply OK.',
    verify: r => expectCall(r, 'Grep', t => /constants/i.test(t), 'a matching line', onAbap),
  },
  {
    name: 'LSP documentSymbol', maxTurns: 6,
    prompt: 'Read abap:ZCL_COFFEE.CLAS lines 1-3 to get its canonical URI, then call the LSP tool with operation documentSymbol on that URI (line 1, character 1). Reply OK.',
    verify: r => expectCall(r, 'LSP', t => /zcl_coffee/i.test(t), 'an outline', c => c.input.operation === 'documentSymbol'),
  },
  {
    name: 'LSP findReferences', maxTurns: 6,
    prompt: 'Read abap:ZCL_COFFEE.CLAS lines 1-3 to get its canonical URI, then call the LSP tool with operation findReferences on that URI at line 2, character 8 (the class name). Reply OK.',
    verify: r => expectCall(r, 'LSP', t => t.length > 0, 'references', c => c.input.operation === 'findReferences'),
  },
  {
    name: 'Grep glob name pattern',
    prompt: 'Use the Grep tool once with path "abap:", pattern "lcl_" and glob "cl_aff_l*", then reply OK.',
    verify: r => expectCall(r, 'Grep', t => {
      const files = t.split('\n').filter(line => line.startsWith('abap:/'));
      return files.length > 0 && files.every(line => /\/(CL_AFF_LANGUAGE_CONVERTER|CL_AFF_LOG)\//.test(line)) && files.some(line => line.includes('/CL_AFF_LOG/'));
    }, 'files of CL_AFF_LANGUAGE_CONVERTER and CL_AFF_LOG only', onAbap),
  },
  {
    name: 'Grep glob include',
    prompt: 'Use the Grep tool once with path "abap:", pattern "lcl_" and glob "SAFF_CORE, *.testclasses.abap", then reply OK.',
    verify: r => expectCall(r, 'Grep', t => {
      const files = t.split('\n').filter(line => line.startsWith('abap:/'));
      return files.length > 0 && files.every(line => line.endsWith('.clas.testclasses.abap'));
    }, 'testclasses files only', onAbap),
  },
  {
    name: 'Grep repository -C',
    prompt: 'Use the Grep tool once with path "abap:", pattern "lcl_sap1_bcp47_cache implementation", glob "SAFF_CORE", output_mode "content" and -C 2, then reply OK.',
    verify: r => expectCall(r, 'Grep', t => /clas\.implementations\.abap:30:class lcl_sap1_bcp47_cache implementation/i.test(t) && /clas\.implementations\.abap-32-/.test(t), 'the match with context lines', onAbap),
  },
  {
    name: 'LSP workspaceSymbol',
    prompt: 'Call the LSP tool once with operation workspaceSymbol, filePath "abap:", line 1, character 1 and query "cl_aff_file_n". Reply OK.',
    verify: r => expectCall(r, 'LSP', t => /Found \d+ symbols? in workspace/.test(t) && t.includes('abap:CL_AFF_FILE_NAME_MAPPER.CLAS') && t.includes('abap:CL_AFF_FILE_NAME_PATTERN.CLAS'), 'both CL_AFF_FILE_NAME_* classes', c => c.input.operation === 'workspaceSymbol'),
  },
  {
    name: 'LSP hover at 1:1', maxTurns: 3,
    prompt: 'Call the LSP tool once with operation hover, filePath "abap:CL_SEEF_AFF_OBJECTHANDLER_ENHO", line 1, character 1. Reply OK.',
    verify: r => expectCall(r, 'LSP', t => /^Hover info at 1:\d+:/.test(t.trim()) && /cl_seef_aff_objecthandler_enho/i.test(t), 'the class hover under native\'s header', c => c.input.operation === 'hover'),
  },
  {
    name: 'LSP goToDefinition one', maxTurns: 3,
    prompt: 'Call the LSP tool once with operation goToDefinition, filePath "abap:CL_SEEF_AFF_OBJECTHANDLER_ENHO", line 3, character 1. Reply OK.',
    verify: r => expectCall(r, 'LSP', t => /^Defined in abap:cl_aff_object_handler\.clas\.abap:\d+:\d+\nPackage: /.test(t.trim()), 'native\'s Defined in for the superclass', c => c.input.operation === 'goToDefinition'),
  },
  {
    name: 'search (plan mode)', args: ['--permission-mode', 'plan'],
    prompt: 'Call mcp__abap__search with pattern "ZCL_COFFEE*", then reply OK.',
    verify: r => expectCall(r, 'mcp__abap__search', t => /ZCL_COFFEE/i.test(t), 'ZCL_COFFEE'),
  },
  {
    name: '@abap: mention', maxTurns: 1, args: ['--disallowedTools', 'Read,Grep,Glob,LSP,Bash'],
    prompt: 'Without using any tool: in @abap:ZCL_COFFEE, what is the name of the type declared with "types:"? Reply with the name only.',
    verify: r => r.calls.length ? `the model used tools: ${r.calls.map(c => c.name).join(', ')}` :
      /char4/i.test(r.resultText) ? undefined : `the attached source did not reach the model: "${r.resultText.slice(0, 120)}"`,
  },
  {
    // Reaches the mod after the permission check (Write is allowed for this run) and creates nothing: CTS records an SAP-named
    // class in SAP's SEOK, refused by default (or, with writeTransportable on, for lacking a session request).
    // Outside the mod's folder: Claude Code holds a Write under a --plugin-dir as a sensitive file and asks.
    name: 'Write (recorded creation refused)', cwd: scratch, args: ['--permission-mode', 'default', '--allowedTools', 'Write'],
    prompt: 'Use the Write tool once with file_path "abap:SEOK/cl_ccabap_smoke.clas.abap" and content "\\"! <p class=\\"shorttext synchronized\\">smoke</p>\\nCLASS cl_ccabap_smoke DEFINITION PUBLIC.\\nENDCLASS.\\nCLASS cl_ccabap_smoke IMPLEMENTATION.\\nENDCLASS." (\\n are line breaks). Do not call any other tool. Reply OK.',
    verify: r => {
      const write = r.calls.find(call => call.name === 'Write' && onAbap(call));
      if (!write) return 'no Write on abap: was made';
      return /CTS records the creation|records changes in a transport request/.test(write.text ?? '') && /Nothing was created/.test(write.text ?? '')
        ? undefined : `expected a refusal that created nothing, got: ${(write.text ?? 'no result').slice(0, 160)}`;
    },
  },
  ...CASES.map(caseCheck),
];

const EDIT_CHECK: Check = {
  name: 'Edit + revert', maxTurns: 8,
  prompt: 'On abap:ZCL_COFFEE.CLAS only: Read lines 1-2. Then use Edit to replace the exact line `"! something` with `"! something smoke`. ' +
    'Then Read lines 1-2 again and use Edit to replace `"! something smoke` with `"! something`. Do not activate anything. Reply OK.',
  verify: r => {
    const edits = r.calls.filter(call => call.name === 'Edit' && onAbap(call));
    if (edits.length < 2) return `expected 2 Edits, saw ${edits.length}`;
    const failed = edits.find(call => call.isError || call.text === undefined);
    if (failed) return `an Edit failed: ${(failed.text ?? 'no result').slice(0, 160)}`;
    // The model may carry neighbouring lines in old_string/new_string: the first line is what must be back.
    const last = String(edits[edits.length - 1]!.input.new_string ?? '');
    return last.split('\n')[0] === '"! something' ? undefined : `the last Edit did not revert: new_string ${JSON.stringify(last.slice(0, 80))}`;
  },
};

// Repository Grep with context lines shows full lines, which count as read: an Edit inside them needs no Read.
const GREP_EDIT_CHECK: Check = {
  name: 'Grep -C + Edit + revert', maxTurns: 8,
  prompt: 'Use the Grep tool with path "abap:", pattern "something", glob "zcl_coffee*", output_mode "content" and -C 1. Without reading anything else, use Edit on the URI the Grep printed to replace the exact line `"! something` with `"! something smoke`, ' +
    'then Edit again to replace `"! something smoke` with `"! something`. Do not activate anything. Reply OK.',
  verify: r => {
    if (r.calls.some(call => call.name === 'Read')) return 'the model read the object, so the Grep evidence was not what allowed the Edit';
    const edits = r.calls.filter(call => call.name === 'Edit' && onAbap(call));
    if (edits.length < 2) return `expected 2 Edits, saw ${edits.length}${edits[0]?.text ? `: ${edits[0].text.slice(0, 160)}` : ''}`;
    const failed = edits.find(call => call.isError || call.text === undefined);
    if (failed) return `an Edit failed: ${(failed.text ?? 'no result').slice(0, 160)}`;
    const last = String(edits[edits.length - 1]!.input.new_string ?? '');
    return last.split('\n')[0] === '"! something' ? undefined : `the last Edit did not revert: new_string ${JSON.stringify(last.slice(0, 80))}`;
  },
};

// After a save, only the lines it replaced still count as shown: an Edit of another line that was read before the
// save is refused until it is read again. Line 2 gets a trailing comment, so a wrong pass would still compile.
const STALE_EDIT_CHECK: Check = {
  name: 'Edit refused after a save without a reread', maxTurns: 10,
  prompt: 'On abap:ZCL_COFFEE.CLAS only: Read lines 1-3. Every Edit takes the canonical abap:/repotree-v1/… URI the Read reports. ' +
    'Use Edit to replace the exact line `"! something` with `"! something smoke`. Then, without reading again, use Edit to append ` " smoke` to the end of line 2, exactly as the Read showed it; it is expected to be refused: do not retry it and do not Read. ' +
    'Finally use Edit to replace `"! something smoke` with `"! something`. Do not activate anything. Reply OK.',
  verify: r => {
    // Only Edits on the canonical URI: one on a short name is refused before any evidence is looked at.
    const edits = r.calls.filter(call => call.name === 'Edit' && String(call.input.file_path ?? '').startsWith('abap:/repotree-v1/'));
    const first = edits[0], refused = edits.find(call => !String(call.input.old_string ?? '').includes('something'));
    if (!first || first.isError || first.text === undefined) return `the first Edit did not save: ${(first?.text ?? 'no Edit').slice(0, 160)}`;
    if (!refused) return `no Edit of line 2 was made; Edits: ${edits.map(call => JSON.stringify(call.input.old_string)).join(' | ')}`;
    const between = r.calls.slice(r.calls.indexOf(first) + 1, r.calls.indexOf(refused));
    if (between.some(call => call.name === 'Read' || call.name === 'Grep')) return 'the model read the object again before the line 2 Edit';
    const refusal = refused.text ?? '';
    if (!/no longer count|beyond the lines shown|again before editing/.test(refusal)) {
      return `the line 2 Edit was not refused${refused.isError ? '' : ' (it saved: remove the trailing " smoke comment from line 2 of ZCL_COFFEE)'}: ${refusal.slice(0, 160)}`;
    }
    const last = edits[edits.length - 1]!;
    if (last === refused || last.isError) return `the revert Edit failed: ${(last.text ?? 'no result').slice(0, 160)}`;
    return String(last.input.new_string ?? '').split('\n')[0] === '"! something' ? undefined : `the last Edit did not revert: new_string ${JSON.stringify(String(last.input.new_string).slice(0, 80))}`;
  },
};

// ---- Contract: the adt-dev tools the mod calls are on the server ----------------------------------------------------

/** A JSON-RPC answer from a plain JSON body or from SSE `data:` lines. */
function parseRpc(body: string, contentType: string, id?: number): Record<string, unknown> | undefined {
  const bodies = /text\/event-stream/i.test(contentType)
    ? body.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
    : [body];
  for (const text of bodies) {
    try {
      const message: unknown = JSON.parse(text);
      if (isRecord(message) && (id === undefined || message.id === id)) return message;
    } catch { /* not JSON: next */ }
  }
  return undefined;
}

async function contract(server: string, where: Where): Promise<boolean> {
  const found = findServer(server, where);
  if (!found.entry) {
    console.log(`FAIL contract: ${found.problem ?? `no MCP server "${server}" in ${found.looked.join(', ')} (--server <name>)`}`);
    return false;
  }
  const { url, headers } = found.entry;
  console.log(`Contract: adt-dev server "${server}" from ${found.entry.source}`);
  let session: string | undefined;
  let nextId = 1;
  const post = async (payload: Record<string, unknown>, expectAnswer: boolean) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        ...headers, ...(session ? { 'mcp-session-id': session } : {}),
        ...(session ? { 'mcp-protocol-version': '2025-06-18' } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    session = response.headers.get('mcp-session-id') ?? session;
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText} for ${String(payload.method)}`);
    if (!expectAnswer) return undefined;
    const message = parseRpc(text, response.headers.get('content-type') ?? '', payload.id as number);
    if (!message) throw new Error(`no JSON-RPC answer to ${String(payload.method)}`);
    if (isRecord(message.error)) throw new Error(`${String(payload.method)}: ${String(message.error.message)}`);
    return isRecord(message.result) ? message.result : {};
  };
  try {
    const init = await post({ jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code-abap-smoke', version: '0' } } }, true);
    const info = isRecord(init?.serverInfo) ? init.serverInfo : {};
    const version = String(info.version ?? '?');
    console.log(`  serverInfo: ${String(info.name ?? '?')} ${version}`);
    if (version !== EXPECTED_SERVER_VERSION) console.log(`  WARN: the contract is ${EXPECTED_SERVER_VERSION}, the server says ${version}`);
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
    const offered = new Set<string>();
    let cursor: string | undefined;
    do {
      const list = await post({ jsonrpc: '2.0', id: nextId++, method: 'tools/list', params: cursor ? { cursor } : {} }, true);
      for (const tool of Array.isArray(list?.tools) ? list.tools : []) if (isRecord(tool) && typeof tool.name === 'string') offered.add(tool.name);
      cursor = typeof list?.nextCursor === 'string' ? list.nextCursor : undefined;
    } while (cursor);
    const used = Object.keys(REQUIRED_ADT_TOOLS);
    const missing = used.filter(name => !offered.has(name));
    console.log(`  server offers ${offered.size} tools; the mod calls ${used.length}`);
    if (missing.length) {
      console.log(`FAIL contract: the server lacks ${missing.length} tool(s) the mod calls: ${missing.join(', ')}`);
      return false;
    }
    console.log('PASS contract: every adt-dev tool the mod calls is offered');
    return true;
  } catch (error) {
    // The message never carries a header: only the method and the HTTP status.
    console.log(`FAIL contract: ${(error as Error).message}`);
    return false;
  }
}

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

/** Runs one check and prints its line. True when it passed. */
async function runOne(check: Check, width: number, timeoutMs: number, logDir: string | undefined): Promise<boolean> {
  const started = Date.now();
  const outcome = await run(check, timeoutMs, logDir && resolve(logDir, `${check.name.replace(/\W+/g, '-')}.jsonl`));
  const seconds = ((Date.now() - started) / 1000).toFixed(1).padStart(6);
  const why = outcome.adtConnected === false ? `ENV: ${adtServer} is not connected`
    : outcome.timedOut ? `timed out after ${timeoutMs / 1000} s`
    : check.verify(outcome);
  console.log(`${why ? 'FAIL' : 'PASS'} ${check.name.padEnd(width)} ${seconds} s${why ? `\n  ${why.replace(/\n/g, '\n  ')}` : ''}`);
  return !why;
}

async function main() {
  const timeoutMs = Number(option('--timeout') ?? 300) * 1000;
  const only = option('--only');
  const logDir = option('--log');
  const withEdit = process.argv.includes('--edit');
  const matches = (check: Check) => !only || check.name.toLowerCase().includes(only.toLowerCase());
  const readOnly = CHECKS.filter(matches);
  const edits = (withEdit ? [EDIT_CHECK, GREP_EDIT_CHECK, STALE_EDIT_CHECK] : []).filter(matches);
  const width = Math.max(0, ...[...readOnly, ...edits].map(check => check.name.length));
  if (process.argv.includes('--list')) {
    for (const check of readOnly) console.log(check.name);
    for (const check of edits) console.log(`${check.name} (--edit)`);
    return;
  }
  if (!readOnly.length && !edits.length) { console.log(`no check matches --only ${only}`); process.exitCode = 1; return; }
  if (logDir) mkdirSync(logDir, { recursive: true });
  const where: Where = { home: homedir(), root, env: process.env };
  // The server the mod uses: --server, else the mod's adtServer option in /config, else adt-dev.
  const server = adtServer = option('--server') ?? String(pluginOption(where, 'abap', 'adtServer') ?? 'adt-dev');
  const contractOk = await contract(server, where);
  console.log(`smoke on ${destination}: ${readOnly.length + edits.length} checks, up to ${PARALLEL} at a time${withEdit ? ', Edit checks last, one by one' : ' (Edit skipped; --edit adds it)'}`);
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < readOnly.length) if (!await runOne(readOnly[next++]!, width, timeoutMs, logDir)) failed++;
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, readOnly.length) }, worker));
  // The Edit checks write the same class: never at the same time.
  for (const check of edits) if (!await runOne(check, width, timeoutMs, logDir)) failed++;
  rmSync(scratch, { recursive: true, force: true });
  const total = readOnly.length + edits.length;
  console.log(`${failed || !contractOk ? 'FAILED' : 'all passed'}: contract ${contractOk ? 'ok' : 'FAIL'}, ${total - failed} of ${total} checks passed`);
  process.exitCode = failed || !contractOk ? 1 : 0;
}

await main();
