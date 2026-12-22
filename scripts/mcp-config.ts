// An MCP server's entry as Claude Code would pick it for a session in `root`, for the smoke test's contract check,
// which talks to the server without a model or a session. In Claude Code's order: the local scope (~/.claude.json,
// this project), the project's .mcp.json, the user scope (~/.claude.json), then the enabled plugins that ship it
// (`plugin:<plugin>:<server>` names one plugin's server). ${VAR}, ${VAR:-default}, ${CLAUDE_PLUGIN_ROOT} and
// ${user_config.<key>} expand; what can't be expanded is named, never a value.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type ServerEntry = { url: string; headers: Record<string, string>; source: string };
export type Lookup = { entry?: ServerEntry; problem?: string; looked: string[] };
export type Where = { home: string; root: string; env: Readonly<Record<string, string | undefined>> };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const readJson = (path: string): unknown => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; } };
const serversOf = (config: unknown): Record<string, unknown> | undefined => isRecord(config) && isRecord(config.mcpServers) ? config.mcpServers : undefined;

/** ${NAME} and ${NAME:-default} from vars; the names without a value (and no default) are returned, not thrown. */
export function expand(text: string, vars: Readonly<Record<string, string | undefined>>): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  const out = text.replace(/\$\{([^}:]+)(?::-([^}]*))?\}/g, (whole, name: string, fallback: string | undefined) => {
    const value = vars[name] ?? fallback;
    if (value === undefined) { unresolved.push(name); return whole; }
    return value;
  });
  return { text: out, unresolved };
}

/** The settings files' merged value of a key, later files winning per entry: user, project, local. */
function settings(where: Where, key: string): Record<string, unknown> {
  const files = [join(where.home, '.claude', 'settings.json'), join(where.root, '.claude', 'settings.json'), join(where.root, '.claude', 'settings.local.json')];
  return Object.assign({}, ...files.map(file => { const value = (readJson(file) as Record<string, unknown> | undefined)?.[key]; return isRecord(value) ? value : {}; }));
}

/** A plugin option the user set in /config (pluginConfigs["<plugin>@<marketplace>"].options), for any marketplace. */
export function pluginOption(where: Where, plugin: string, option: string): unknown {
  for (const [key, config] of Object.entries(settings(where, 'pluginConfigs'))) {
    if (key.split('@')[0] === plugin && isRecord(config) && isRecord(config.options) && config.options[option] !== undefined) return config.options[option];
  }
  return undefined;
}

type Candidate = { source: string; entry: unknown; vars: Record<string, string | undefined> };

/** The MCP servers of each enabled installed plugin (its .mcp.json and plugin.json mcpServers), with its variables. */
function pluginServers(where: Where, only?: string): { plugin: string; servers: Record<string, unknown>; vars: Record<string, string | undefined>; path: string }[] {
  const enabled = settings(where, 'enabledPlugins');
  const installed = (readJson(join(where.home, '.claude', 'plugins', 'installed_plugins.json')) as { plugins?: Record<string, unknown> } | undefined)?.plugins ?? {};
  const found: ReturnType<typeof pluginServers> = [];
  for (const [key, on] of Object.entries(enabled)) {
    const plugin = key.split('@')[0]!;
    if (on !== true || (only && plugin !== only)) continue;
    const installs = Array.isArray(installed[key]) ? (installed[key] as unknown[]).filter(isRecord) : [];
    const install = installs.find(entry => entry.projectPath === where.root) ?? installs.find(entry => entry.scope === 'user');
    if (typeof install?.installPath !== 'string') continue;
    const path = install.installPath;
    const manifest = readJson(join(path, '.claude-plugin', 'plugin.json'));
    const declared = isRecord(manifest) ? manifest.mcpServers : undefined;
    const fromFile = (file: string) => { const json = readJson(resolve(path, file)); return serversOf(json) ?? (isRecord(json) ? json : {}); };
    const servers = { ...fromFile('.mcp.json'), ...(typeof declared === 'string' ? fromFile(declared) : isRecord(declared) ? declared : {}) };
    const options = Object.entries(settings(where, 'pluginConfigs')).find(([name]) => name === key)?.[1];
    const userConfig = isRecord(options) && isRecord(options.options) ? options.options : {};
    const vars: Record<string, string | undefined> = { CLAUDE_PLUGIN_ROOT: path };
    for (const [option, value] of Object.entries(userConfig)) if (value !== undefined && value !== null) vars[`user_config.${option}`] = String(value);
    found.push({ plugin, servers, vars, path });
  }
  return found;
}

/** Finds the server's entry and expands it; `looked` names every place searched, for the message when it isn't found. */
export function findServer(name: string, where: Where): Lookup {
  const looked: string[] = [];
  const candidates: Candidate[] = [];
  const plugin = /^plugin:([^:]+):(.+)$/.exec(name);
  if (!plugin) {
    const claudeJson = readJson(join(where.home, '.claude.json'));
    const project = isRecord(claudeJson) && isRecord(claudeJson.projects) ? claudeJson.projects[where.root] : undefined;
    candidates.push(
      { source: `~/.claude.json projects["${where.root}"] (local)`, entry: serversOf(project)?.[name], vars: {} },
      { source: `${join(where.root, '.mcp.json')} (project)`, entry: serversOf(readJson(join(where.root, '.mcp.json')))?.[name], vars: {} },
      { source: '~/.claude.json (user)', entry: serversOf(claudeJson)?.[name], vars: {} },
    );
  }
  const server = plugin ? plugin[2]! : name;
  const plugins = pluginServers(where, plugin?.[1]);
  for (const found of plugins) candidates.push({ source: `plugin ${found.plugin} (${found.path})`, entry: found.servers[server], vars: found.vars });
  if (!plugins.length) candidates.push({ source: plugin ? `an enabled, installed plugin ${plugin[1]}` : 'enabled plugins (none ship it)', entry: undefined, vars: {} });

  for (const candidate of candidates) {
    looked.push(candidate.source);
    if (!isRecord(candidate.entry)) continue;
    const vars = { ...where.env, ...candidate.vars };
    if (typeof candidate.entry.url !== 'string') {
      const transport = typeof candidate.entry.command === 'string' ? 'a stdio server' : 'an entry without a url';
      return { looked, problem: `${candidate.source} has ${transport}; the contract check speaks HTTP only` };
    }
    const unresolved: string[] = [];
    const url = expand(candidate.entry.url, vars);
    unresolved.push(...url.unresolved);
    const headers: Record<string, string> = {};
    for (const [header, value] of Object.entries(isRecord(candidate.entry.headers) ? candidate.entry.headers : {})) {
      if (typeof value !== 'string') continue;
      const expanded = expand(value, vars);
      unresolved.push(...expanded.unresolved);
      headers[header] = expanded.text;
    }
    if (unresolved.length) return { looked, problem: `${candidate.source}: no value for ${[...new Set(unresolved)].map(v => `\${${v}}`).join(', ')}` };
    return { looked, entry: { url: url.text, headers, source: candidate.source } };
  }
  return { looked };
}
