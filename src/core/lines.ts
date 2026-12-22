// One line model for every tool: ADT omits the terminal newline from its line count.
export type SourceLines = { lines: string[]; terminal: boolean };

export function sourceLines(content: string): SourceLines {
  const lines = content === '' ? [] : content.split('\n');
  const terminal = content.endsWith('\n');
  if (terminal) lines.pop();
  return { lines, terminal };
}
