import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ADT_CONTRACT, REQUIRED_ADT_TOOLS, SERVER_OPTION, adtCandidates, deniedBy, contractLine, contractNotice, contractStatus, missingTools, serverLine, serverNotice, serverProblem } from '../src/core/contract.ts';

const SRC = join(import.meta.dirname, '..', 'src');

// The tool argument of adt($, config, 'abap_…') and $.mcp.call(server, 'abap_…'): a call, not a name the guard only
// hides or watches (activate, quickfixes_apply, run_action).
const CALL_SITE = /(?:\badt\(\s*\$\s*,\s*[\w.]+|\.mcp\.call\(\s*[\w.]+(?:\([^()]*\))?)\s*,\s*['"`](abap_[a-z_]+)['"`]/g;

/** The adt-dev tools src/ calls. */
function calledTools(dir = SRC, found = new Set<string>()): Set<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) calledTools(path, found);
    else if (path.endsWith('.ts')) for (const m of readFileSync(path, 'utf8').matchAll(CALL_SITE)) found.add(m[1]!);
  }
  return found;
}

test('the required tools are the adt-dev tools src/ calls, not the ones the guard only hides or watches', () => {
  assert.deepEqual(Object.keys(REQUIRED_ADT_TOOLS).sort(), [...calledTools()].sort());
  for (const watched of ['abap_object_activate', 'abap_atc_quickfixes_apply', 'abap_object_run_action']) assert.ok(!(watched in REQUIRED_ADT_TOOLS), watched);
});

test('missing tools are the required ones the server does not offer, in the constant\'s order', () => {
  const all = Object.keys(REQUIRED_ADT_TOOLS);
  assert.deepEqual(missingTools(all), []);
  assert.deepEqual(missingTools(all.filter(t => t !== 'abap_object_list_file_uris' && t !== 'abap_object_check')), ['abap_object_list_file_uris', 'abap_object_check']);
});

test('/abap-status: all there, missing with what breaks and the download link, or not connected', () => {
  const n = Object.keys(REQUIRED_ADT_TOOLS).length;
  assert.equal(contractStatus('adt-dev', { connected: true, missing: [] }),
    `ADT contract: targets ADT 1.2.1 (ADT MCP Server 3.62.1)\n  ✓ adt-dev offers all ${n} tools the mod calls`);
  const missing = contractStatus('adt-dev', { connected: true, missing: ['abap_object_list_file_uris'] });
  assert.match(missing, new RegExp(`✗ adt-dev lacks 1 tool of the ${n} the mod calls:`));
  assert.match(missing, /abap_object_list_file_uris: class outlines with includes, Grep on function groups/);
  assert.ok(missing.endsWith(`Install ADT 1.2.1: ${ADT_CONTRACT.url}`));
  assert.match(contractStatus('adt-dev', { connected: false, message: 'adt-dev failed to connect.', reason: 'failed' }), /✗ adt-dev not connected: adt-dev failed to connect\. Check \/mcp\.$/);
});

test('a server name /mcp does not list: the status, the logo and the model point at /config, with the servers that look like ADT', () => {
  assert.equal(SERVER_OPTION, '/config → abap → ADT MCP server');
  const named = contractStatus('adt-dev', { connected: false, message: 'not listed', reason: 'unlisted', candidates: ['sap-adt'] });
  assert.match(named, /✗ No MCP server named "adt-dev" in this session\. Set your ADT MCP server's name, as \/mcp lists it, in \/config → abap → ADT MCP server\. Servers that offer ADT tools: sap-adt\.$/);
  assert.match(serverProblem('adt-dev', { message: '', reason: 'unlisted', candidates: [] }), /No connected server offers ADT tools: add the ADT MCP server of ADT for VS Code to \.mcp\.json \(any name\)/);
  assert.equal(serverNotice('adt-dev', ['sap-adt']), 'abap: no MCP server "adt-dev" (found: sap-adt) · set /config → abap → ADT MCP server · /abap-status');
  assert.equal(serverNotice('adt-dev'), 'abap: no MCP server "adt-dev" · set /config → abap → ADT MCP server · /abap-status');
  assert.match(serverLine('adt-dev', ['sap-adt']), /^The ADT MCP server "adt-dev" is not in this session, so abap: paths fail\. Servers that offer ADT tools: sap-adt\. Tell the user once[^]*never call another server's abap_ tools instead\.$/);
});

test('ADT-looking servers are found by abap_destination_list, whatever their name', () => {
  assert.deepEqual(adtCandidates(['Read', 'mcp__sap-adt__abap_destination_list', 'mcp__sap-adt__abap_object_check', 'mcp__plugin_adt_adt__abap_destination_list', 'mcp__other__list']), ['plugin_adt_adt', 'sap-adt']);
  assert.deepEqual(adtCandidates([]), []);
});

test('the logo line and the model\'s line name the gap', () => {
  assert.equal(contractNotice('adt-dev', ['a', 'b']), 'abap: adt-dev lacks 2 tools the mod needs (targets ADT 1.2.1) · /abap-status');
  const line = contractLine('adt-dev', ['abap_object_create', 'abap_object_validate_creation']);
  assert.match(line, /^adt-dev lacks abap_object_create, abap_object_validate_creation, which the mod \(written for ADT 1\.2\.1 \(ADT MCP Server 3\.62\.1\)\) calls\. Not working: Write of a new object\. Tell the user once/);
});

test('a deny rule on the tool or its whole server hides it from the model; that is not a missing tool', () => {
  const prefix = 'mcp__adt-dev__';
  assert.ok(deniedBy(['mcp__adt-dev__abap_object_check'], prefix, 'abap_object_check'));
  assert.ok(deniedBy(['mcp__adt-dev'], prefix, 'abap_object_check'));
  assert.ok(deniedBy(['mcp__adt-dev__*'], prefix, 'abap_object_check'));
  assert.ok(!deniedBy(['mcp__adt-dev__abap_object_create', 'Bash', 'mcp__other'], prefix, 'abap_object_check'));
  const status = contractStatus('adt-dev', { connected: true, missing: [], denied: ['abap_object_check'] });
  assert.match(status, /✓ adt-dev offers all \d+ tools the mod calls\n  Hidden from the model by a deny rule, still called by the mod: abap_object_check$/);
});
