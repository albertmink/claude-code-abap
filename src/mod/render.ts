// How remote tool rows and prompts are drawn: short object labels instead of repotree URIs, an Edit's
// syntax check as diagnostics under its diff, and what an @abap: mention attached.
import type { On } from 'claude-code';
import { displayName } from '../core/uri.ts';
import { isRecord } from '../core/json.ts';
import { DIAGNOSTIC_LINES } from '../core/diagnostics.ts';
import { type ModState, adtServer, boundDestination } from './state.ts';
import { contractNotice, serverNotice } from '../core/contract.ts';
import { knownContract } from './contract.ts';
import { LABELLED } from './tools.ts';

// The input and output fields of a tool row that may hold a remote path.
const PATH_FIELDS = ['file_path', 'path', 'filePath', 'uri'];

/** The object with each remote path field shortened for display, or undefined when there is none. */
export function shortPaths<T>(value: T, bound: string | undefined): T | undefined {
  if (!isRecord(value)) return undefined;
  let changed = false;
  const copy: Record<string, unknown> = { ...value };
  for (const field of PATH_FIELDS) {
    if (typeof copy[field] !== 'string') continue;
    const path = copy[field] as string;
    const shown = displayName(path, bound);
    if (shown !== path) { copy[field] = shown; changed = true; }
  }
  // Read's output holds its path one level down, in file.
  const file = shortPaths(copy.file, bound);
  if (file) { copy.file = file; changed = true; }
  return changed ? copy as T : undefined;
}

export function registerRender(on: On, state: ModState) {
  // Under the logo, only when the configured ADT MCP server is not in the session or lacks tools the mod calls:
  // one dim line, like Claude Code's own notices. The server may connect after the logo is drawn: prompt.context
  // checks again and redraws it then.
  on('ui.render', { component: 'Welcome' }, async ($, e, next) => {
    const drawn = await next(e);
    const check = await knownContract($, state);
    const server = adtServer(state);
    const notice = !check ? undefined
      : !check.connected ? serverNotice(server, check.candidates)
      : check.missing.length ? contractNotice(server, check.missing) : undefined;
    if (!notice) return drawn;
    const { Box, Text } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [drawn, Text({ dimColor: true, children: notice })] });
  });

  // A remote tool row reads Read(abap:ZCL_FOO.clas.abap), not the whole repotree URI; expanded (ctrl+o), the URI.
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    if (!LABELLED.includes(e.props.tool) || e.props.isExpanded) return next(e);
    const input = shortPaths(e.props.input, boundDestination(state));
    return input ? next({ ...e, props: { ...e.props, input } }) : next(e);
  });

  // The result row (Edit's diff header, Read's line count) names the same file the same way.
  // Beneath a remote Edit's diff, its syntax check: ✘ errors and ⚠ warnings with their lines, as diagnostics show.
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (!LABELLED.includes(e.props.tool)) return next(e);
    const output = e.props.isExpanded ? undefined : shortPaths(e.props.output, boundDestination(state));
    const drawn = await (output ? next({ ...e, props: { ...e.props, output } }) : next(e));
    const found = e.props.tool === 'Edit' || e.props.tool === 'Write' ? state.findings.get(e.props.tool_use_id) : undefined;
    if (!found?.length) return drawn;
    const { Box, Text } = $.ui.resolve(e);
    const shown = found.slice(0, DIAGNOSTIC_LINES).map(f => Text({
      color: f.severity === 'error' ? 'error' : 'warning',
      children: `${f.severity === 'error' ? '✘' : '⚠'} [Line ${f.line}:${f.column}] ${f.message}`,
    }));
    const more = found.length > DIAGNOSTIC_LINES ? [Text({ dimColor: true, children: `… and ${found.length - DIAGNOSTIC_LINES} more` })] : [];
    return Box({ flexDirection: 'column', children: [drawn, ...shown, ...more] });
  });

  // Under the prompt row that carries an @abap: mention: a dim line saying what was attached.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    const text = typeof e.props?.text === 'string' ? e.props.text : '';
    const notes = [...state.mentions.entries()].filter(([mentioned]) => text.includes(`@${mentioned}`));
    if (!notes.length) return drawn;
    const { Box, Text } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [drawn, ...notes.map(([mentioned, summary]) =>
      Text({ dimColor: true, children: `  ↳ @${mentioned}: ${summary}` }))] });
  });
}
