// claude-code-abap: Claude Code's built-in Read, Grep, Glob, Edit and LSP tools on remote ABAP objects.
// A call whose path contains abap: is answered here and never reaches the local tool;
// every other call goes on unchanged with next(e). This file is the wiring; the hooks live in src/mod/.
import type { On } from 'claude-code';
import { helperGuidance } from '../src/core/guidance.ts';
import { type Options, newState } from '../src/mod/state.ts';
import { registerSession } from '../src/mod/session.ts';
import { registerTools } from '../src/mod/tools.ts';
import { registerAdtGuard } from '../src/mod/adt-guard.ts';
import { registerCommands } from '../src/mod/commands.ts';
import { registerTypeahead } from '../src/mod/typeahead.ts';
import { registerPromptContext } from '../src/mod/prompt-context.ts';
import { registerRender } from '../src/mod/render.ts';
import { registerKept } from '../src/mod/kept.ts';
import { DESTINATION_HINT } from '../src/mod/destination.ts';

export function register(on: On, userOptions: Options) {
  const state = newState(userOptions);

  on('session.start', async ($, e, next) => {
    await $.tool.register({ name: 'search', description: helperGuidance.search, isDeferred: false, inputSchema: {
      type: 'object', required: ['pattern'], additionalProperties: false, properties: {
        pattern: { type: 'string', description: 'Object name pattern with * wildcards' },
        maximumResults: { type: 'integer', minimum: 1, maximum: 50 },
        objectTypes: { type: 'array', items: { type: 'string' }, description: 'e.g. ["CLAS", "INTF"]' },
        packages: { type: 'array', items: { type: 'string' } },
      } } });
    await $.tool.register({ name: 'run', description: helperGuidance.run, isDeferred: false, runsCode: true, inputSchema: {
      type: 'object', required: ['uri'], additionalProperties: false, properties: {
        uri: { type: 'string', description: 'Canonical URI of the class main file (*.clas.abap)' },
      } } });
    await $.tool.register({ name: 'destination', description: helperGuidance.destination, isDeferred: false, inputSchema: {
      type: 'object', required: ['destination'], additionalProperties: false, properties: {
        destination: { type: 'string', description: 'Destination ID (DEV_000_USER_EN) or system ID (DEV) the user named' },
      } } });
    await $.tool.register({ name: 'transport', description: helperGuidance.transport, isDeferred: false, inputSchema: {
      type: 'object', additionalProperties: false, properties: {
        transport: { type: 'string', description: 'A request number the user chose (A4HK900123), or "" to clear it' },
        description: { type: 'string', maxLength: 60, description: 'Short description of a new request (creates one)' },
        path: { type: 'string', description: 'The abap:<PACKAGE>/<name>.<type>.abap the new request is for' },
      } } });
    try { await $.command.register({ name: 'abap-destination', description: 'Bind this session to an ADT destination (no argument: list them)', argumentHint: DESTINATION_HINT }); }
    catch { /* a name clash only loses the command */ }
    try { await $.command.register({ name: 'abap-status', description: 'Show the ABAP destination, MCP server and language server state' }); }
    catch { /* a name clash only loses the command */ }
    // A (re)loaded mod is not asked about tools already listed: ask again so the hiding holds now.
    $.ui.invalidate('tool.offer');
    return next(e);
  });

  registerSession(on, state);
  registerTools(on, state);
  registerAdtGuard(on, state);
  registerCommands(on, state);
  registerTypeahead(on, state);
  registerPromptContext(on, state);
  registerRender(on, state);
  registerKept(on, state);
}
