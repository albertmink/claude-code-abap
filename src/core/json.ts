// Narrowing for untrusted JSON: MCP results, LSP replies, kept state.

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text blocks of an MCP result's content, joined by newlines. */
export function contentText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content.filter(block => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map(block => (block as { text: string }).text).join('\n');
}
