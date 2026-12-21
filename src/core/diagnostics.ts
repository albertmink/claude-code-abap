// Syntax check findings after a remote Edit, shown the way Claude Code shows a language server's diagnostics.
import { displayName } from './uri.ts';

export type Finding = { severity: 'error' | 'warning'; file: string; line: number; column: number; message: string };

// Lines the model reads at most; the rest is counted.
export const DIAGNOSTIC_LINES = 20;

/**
 * adt-dev's abap_object_check text: "Check successful", or "Errors:" / "Warnings:" sections holding a common URI
 * prefix, per-file suffix lines and "line:offset short text" rows (offset zero-based). Returns undefined for text
 * of another shape, so the caller can fall back to it.
 */
export function parseCheck(text: string): Finding[] | undefined {
  const trimmed = text.trim();
  if (/^check successful\.?$/i.test(trimmed)) return [];
  if (/^syntax check completed with /i.test(trimmed)) return parseCompletedCheck(trimmed);
  if (!/^(errors|warnings):/im.test(trimmed)) return undefined;
  const findings: Finding[] = [];
  let severity: Finding['severity'] | undefined, prefix = '', file = '';
  for (const raw of trimmed.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const headline = /^(errors|warnings):$/i.exec(line);
    if (headline) { severity = headline[1]!.toLowerCase() === 'errors' ? 'error' : 'warning'; prefix = ''; file = ''; continue; }
    const row = /^(\d+):(\d+) (.+)$/.exec(line);
    if (row && severity) {
      findings.push({ severity, file: file || prefix, line: Number(row[1]), column: Number(row[2]) + 1, message: row[3]! });
      continue;
    }
    // A full URI is the common prefix (or the only file); anything else is a file below it.
    if (/^[a-z]+:\//i.test(line)) { prefix = line; file = /\.[a-z0-9]+$/i.test(line) ? line : ''; }
    else file = prefix + line;
  }
  return severity ? findings : undefined;
}

/**
 * ADT 1.2.1's abap_object_check text: "Syntax check completed with errors:" (or warnings), then per file its URI and
 * "- message [Ln 42, Col 14]" rows, the column zero-based. 1.2.1 reports no warnings next to errors, nor alone
 * (a test system, 2026-12-21: a class with two warnings reads "Check successful").
 */
function parseCompletedCheck(text: string): Finding[] | undefined {
  const findings: Finding[] = [];
  let severity: Finding['severity'] | undefined, file = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const headline = /^syntax check completed with (errors|warnings)/i.exec(line);
    if (headline) { severity = headline[1]!.toLowerCase() === 'errors' ? 'error' : 'warning'; continue; }
    const row = /^-\s+(.+?)\s*\[Ln (\d+), Col (\d+)\]$/.exec(line);
    if (row && severity) { findings.push({ severity, file, line: Number(row[2]), column: Number(row[3]) + 1, message: row[1]! }); continue; }
    if (/^[a-z]+:\//i.test(line)) file = line;
  }
  // "completed with errors" without a row read is no clean check: the caller shows the text.
  return severity && findings.length ? findings : undefined;
}

/** "✘ [Line 12:5] message", errors first, as the model reads new diagnostics after an edit. */
export function diagnosticsContext(findings: readonly Finding[], editedUri: string, bound: string): string {
  if (!findings.length) return `Syntax check after save: no errors or warnings in ${displayName(editedUri, bound)}'s object.`;
  const sorted = [...findings].sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'));
  const byFile = new Map<string, Finding[]>();
  for (const finding of sorted.slice(0, DIAGNOSTIC_LINES)) {
    const name = finding.file ? displayName(finding.file, bound) : displayName(editedUri, bound);
    byFile.set(name, [...(byFile.get(name) ?? []), finding]);
  }
  const errors = findings.filter(f => f.severity === 'error').length;
  const lines = [`Syntax check after save: ${errors} error${errors === 1 ? '' : 's'}, ${findings.length - errors} warning${findings.length - errors === 1 ? '' : 's'}.`];
  for (const [name, list] of byFile) {
    lines.push('', `${name}:`, ...list.map(f => `  ${f.severity === 'error' ? '✘' : '⚠'} [Line ${f.line}:${f.column}] ${f.message}`));
  }
  if (findings.length > DIAGNOSTIC_LINES) lines.push('', `… and ${findings.length - DIAGNOSTIC_LINES} more.`);
  if (errors) lines.push('', 'The edit is saved, but the object cannot be activated until the errors are fixed.');
  return lines.join('\n');
}
