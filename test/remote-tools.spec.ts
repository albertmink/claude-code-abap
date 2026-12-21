import test from 'node:test';
import assert from 'node:assert/strict';
import { REMOTE_TOOLS, NATIVE, LABELLED, DESCRIBED } from '../src/mod/tools.ts';

test('the literal matchers name exactly the handler table: built-ins at tool.call, the rest by their entry', () => {
  const atCall = Object.keys(REMOTE_TOOLS).filter(tool => (REMOTE_TOOLS as Record<string, { at: string }>)[tool]!.at === 'tool.call');
  assert.deepEqual([...NATIVE, 'mcp__abap__search'].sort(), atCall.sort());
  assert.deepEqual(Object.keys(REMOTE_TOOLS).filter(tool => (REMOTE_TOOLS as Record<string, { at: string }>)[tool]!.at === 'tool.run'), ['mcp__abap__run', 'Write']);
  assert.deepEqual([...DESCRIBED], [...NATIVE, 'Write']);
  assert.deepEqual([...LABELLED].sort(), [...NATIVE, 'mcp__abap__run', 'Write'].sort());
});
