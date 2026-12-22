import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expand, findServer, pluginOption, type Where } from '../scripts/mcp-config.ts';

function place(): Where & { write: (path: string, value: unknown) => void } {
  const base = mkdtempSync(join(tmpdir(), 'mcp-config-'));
  const home = join(base, 'home'), root = join(base, 'repo');
  const write = (path: string, value: unknown) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, JSON.stringify(value)); };
  mkdirSync(home, { recursive: true }); mkdirSync(root, { recursive: true });
  return { home, root, env: { ADT_TOKEN: 'secret' }, write };
}
const http = (url: string, headers?: Record<string, string>) => ({ type: 'http', url, ...(headers ? { headers } : {}) });

test('the server entry is found in Claude Code\'s order: local, project .mcp.json, user', () => {
  const where = place();
  assert.equal(findServer('adt-dev', where).entry, undefined);
  where.write(join(where.home, '.claude.json'), { mcpServers: { 'adt-dev': http('http://user') } });
  assert.equal(findServer('adt-dev', where).entry?.url, 'http://user');
  where.write(join(where.root, '.mcp.json'), { mcpServers: { 'adt-dev': http('http://project', { Authorization: 'Bearer ${ADT_TOKEN}', 'X-Other': '${MISSING:-x}' }) } });
  const project = findServer('adt-dev', where).entry!;
  assert.equal(project.url, 'http://project');
  assert.deepEqual(project.headers, { Authorization: 'Bearer secret', 'X-Other': 'x' });
  where.write(join(where.home, '.claude.json'), { mcpServers: { 'adt-dev': http('http://user') }, projects: { [where.root]: { mcpServers: { 'adt-dev': http('http://local') } } } });
  assert.equal(findServer('adt-dev', where).entry?.url, 'http://local');
});

test('a server an enabled plugin ships, by its name or as plugin:<plugin>:<server>, with its variables', () => {
  const where = place();
  const install = join(where.home, '.claude', 'plugins', 'cache', 'm', 'adt-dev', '1.0.0');
  where.write(join(install, '.claude-plugin', 'plugin.json'), { name: 'adt-dev', mcpServers: { 'adt-dev': http('${user_config.url}', { Authorization: 'Bearer ${ADT_TOKEN}' }) } });
  where.write(join(where.home, '.claude', 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'adt-dev@m': [{ scope: 'user', installPath: install }] } });
  // Installed but not enabled: not a server of the session.
  assert.equal(findServer('adt-dev', where).entry, undefined);
  where.write(join(where.root, '.claude', 'settings.local.json'), { enabledPlugins: { 'adt-dev@m': true } });
  assert.match(findServer('adt-dev', where).problem!, /no value for \$\{user_config\.url\}/);
  where.write(join(where.home, '.claude', 'settings.json'), { pluginConfigs: { 'adt-dev@m': { options: { url: 'http://plugin' } }, 'abap@inline': { options: { adtServer: 'plugin:adt-dev:adt-dev' } } } });
  for (const name of ['adt-dev', 'plugin:adt-dev:adt-dev']) {
    const entry = findServer(name, where).entry!;
    assert.equal(entry.url, 'http://plugin', name);
    assert.deepEqual(entry.headers, { Authorization: 'Bearer secret' });
  }
  assert.equal(findServer('plugin:other:adt-dev', where).entry, undefined);
  assert.equal(pluginOption(where, 'abap', 'adtServer'), 'plugin:adt-dev:adt-dev');
});

test('a stdio entry and missing variables are named, never a value', () => {
  const where = place();
  where.write(join(where.home, '.claude.json'), { mcpServers: { 'adt-dev': { command: 'adt-dev' }, other: http('http://x', { Authorization: 'Bearer ${NOPE}' }) } });
  assert.match(findServer('adt-dev', where).problem!, /stdio server; the contract check speaks HTTP only/);
  assert.match(findServer('other', where).problem!, /no value for \$\{NOPE\}/);
  assert.deepEqual(expand('${A}-${B:-b}', { A: 'a' }), { text: 'a-b', unresolved: [] });
});
