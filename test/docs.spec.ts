// Docs drift: the facts the docs state that can be checked against the code. One home per fact (CLAUDE.md);
// when one of these fails, update the doc named in the message, then the test if the fact moved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ADT_CONTRACT } from '../src/core/contract.ts';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const readme = read('README.md'), soul = read('SOUL.md');
const plugin = JSON.parse(read('.claude-plugin/plugin.json'));

test('README names the Claude Code version plugin.json requires', () => {
  const required = /([\d.]+)/.exec(plugin.engines['claude-code'])![1]!;
  assert.match(readme, new RegExp(`Claude Code \\*\\*${required.replaceAll('.', '\\.')} or later\\*\\*`), `README.md Requirements: say ${required}`);
});

test('README names every /config option', () => {
  for (const [key, option] of Object.entries<{ title: string }>(plugin.userConfig)) {
    assert.ok(readme.includes(`**${option.title}**`), `README.md Setup: list /config option **${option.title}** (${key})`);
  }
});

test('README lists every tool and slash command the mod registers', () => {
  const register = read('hooks/register.ts');
  const tools = [...register.matchAll(/\$\.tool\.register\(\{ name: '([\w-]+)'/g)].map(m => `mcp__abap__${m[1]}`);
  const commands = [...register.matchAll(/\$\.command\.register\(\{ name: '([\w-]+)'/g)].map(m => `/${m[1]}`);
  assert.ok(tools.length && commands.length, 'no registrations found: the pattern in this test is out of date');
  for (const name of [...tools, ...commands]) assert.ok(readme.includes(`\`${name}\``), `README.md tools table: add ${name}`);
});

test('README lists every skill the plugin ships', () => {
  const skills = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => {
    const name = /^name:\s*(\S+)/m.exec(read(`skills/${d.name}/SKILL.md`))?.[1] ?? d.name;
    return `/${plugin.name}:${name}`;
  });
  assert.ok(skills.length, 'no skills found under skills/');
  for (const name of skills) assert.ok(readme.includes(`\`${name}\``), `README.md Skills table: add ${name}`);
});

test("SOUL's survival table matches what is kept in $.state", () => {
  const type = /export type AbapKeptSession = \{([\s\S]*?)\n\};/.exec(read('types/index.d.ts'))![1]!;
  const keys = [...type.matchAll(/^\s+(\w+):/gm)].map(m => m[1]);
  // destination and inactive are what SOUL.md names; inactiveFor and told are bookkeeping for those two.
  assert.deepEqual(keys, ['destination', 'inactiveFor', 'inactive', 'told'], 'the kept value changed: update SOUL.md "What survives what", then this list');
  assert.match(soul, /\| destination, inactive \| kept \(`\$\.state`\)/);
});

test('README names the ADT build the mod targets (src/core/contract.ts): version and download link', () => {
  assert.ok(readme.includes(`ADT MCP Server **${ADT_CONTRACT.serverVersion}**`), `README.md Requirements: name ADT MCP Server **${ADT_CONTRACT.serverVersion}**`);
  assert.ok(readme.includes(`(${ADT_CONTRACT.url})`), `README.md Requirements: link ${ADT_CONTRACT.url}`);
});

test('every relative link in the docs resolves', () => {
  const docs = ['README.md', 'SOUL.md', 'SECURITY.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'docs/architecture.md', 'docs/reference.md'];
  for (const doc of docs) {
    for (const [, target] of read(doc).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/.test(target!)) continue;
      assert.ok(existsSync(join(root, dirname(doc), target!)), `${doc}: broken link ${target}`);
    }
  }
});

test('the marketplace lists the plugin from the repository root, and README installs it by that name', () => {
  const marketplace = JSON.parse(read('.claude-plugin/marketplace.json'));
  const entry = marketplace.plugins.find((p: { name: string }) => p.name === plugin.name);
  assert.ok(entry, `.claude-plugin/marketplace.json: list the plugin "${plugin.name}"`);
  assert.equal(entry.source, './', '.claude-plugin/marketplace.json: the plugin is the repository root');
  assert.ok(readme.includes(`/plugin install ${plugin.name} --marketplace albertmink/claude-code-abap`), 'README.md Install the mod: give the /plugin install line');
});

// GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens. Headings in code fences don't count.
const anchors = (markdown: string) => new Set(markdown.replace(/^```[\s\S]*?^```/gm, '').match(/^#{1,6} .+$/gm)?.map(h =>
  h.replace(/^#+ /, '').toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')) ?? []);

test('every heading link in the docs resolves', () => {
  const docs = ['README.md', 'SOUL.md', 'SECURITY.md', 'CONTRIBUTING.md', 'docs/architecture.md', 'docs/reference.md'];
  for (const doc of docs) {
    for (const [, file, anchor] of read(doc).matchAll(/\]\(([^)#\s]*)#([^)\s]+)\)/g)) {
      if (/^[a-z]+:/.test(file!)) continue;
      const target = file ? join(dirname(doc), file) : doc;
      assert.ok(anchors(read(target)).has(anchor!), `${doc}: no heading #${anchor} in ${target}`);
    }
  }
});
