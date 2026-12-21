import test from 'node:test';
import assert from 'node:assert/strict';
import { isJsonFile, jsonSkeleton, skeletonLegend, jsonPathAt, JSON_ARRAY_KEEP_OVER } from '../src/core/json-skeleton.ts';

// A message class as AFF writes it: 937 messages, the first without text.
const messages = Array.from({ length: 937 }, (_, i) => i === 0 ? { number: '000' } : { number: String(i).padStart(3, '0'), text: `Text ${i}` });
const msag = JSON.stringify({ formatVersion: '1', header: { description: 'General Basis texts', originalLanguage: 'de' }, messages }, null, 2) + '\n';

test('JSON files are told apart by extension', () => {
  assert.ok(isJsonFile('abap:/repotree-v1/D/x/00.msag.json'));
  assert.ok(isJsonFile('abap:/repotree-v1/D/x/zktd.sktdtyp.jsonc'));
  assert.ok(!isJsonFile('abap:/repotree-v1/D/x/zcl_a.clas.abap'));
});

test('a long array keeps its first 3 items; the skeleton is valid JSON with every key of the file', () => {
  const found = jsonSkeleton(msag, 48 * 1024)!;
  const parsed = JSON.parse(found.skeleton);
  assert.deepEqual(Object.keys(parsed), ['formatVersion', 'header', 'messages']);
  assert.deepEqual(parsed.header, { description: 'General Basis texts', originalLanguage: 'de' });
  assert.deepEqual(parsed.messages, messages.slice(0, 3));
  assert.equal(found.totalLines, msag.split('\n').length - 1);
  assert.deepEqual(found.cut, [{ path: 'messages', items: 937, kept: 3, startLine: 7, endLine: found.totalLines - 1, hint: 'Grep for "number": "000" finds one' }]);
  assert.deepEqual(skeletonLegend(found), [
    'The skeleton is valid JSON: every object and key as in the file; each array over 5 items keeps its first 3. Cut arrays:',
    `  messages: 937 items, lines 7-${found.totalLines - 1}; Grep for "number": "000" finds one`,
    'Read a range with offset/limit; a window of the file is not valid JSON on its own.',
  ]);
});

test('arrays up to the limit stay whole; nested arrays are cut and listed with their paths', () => {
  const small = JSON.stringify({ items: Array.from({ length: JSON_ARRAY_KEEP_OVER }, (_, i) => i) }, null, 2);
  assert.deepEqual(jsonSkeleton(small, 1024)!.cut, []);
  assert.deepEqual(skeletonLegend(jsonSkeleton(small, 1024)!), ['Nothing cut: the skeleton is the whole document.']);
  const enho = JSON.stringify({ badiImplementations: Array.from({ length: 8 }, (_, i) => ({ name: `B${i}`, filterValues: Array.from({ length: 9 }, (_, j) => ({ filter: `F${j}` })) })) }, null, 2);
  const found = jsonSkeleton(enho, 48 * 1024)!;
  assert.deepEqual(found.cut.map(array => `${array.path}:${array.items}`), ['badiImplementations:8', 'badiImplementations[0].filterValues:9', 'badiImplementations[1].filterValues:9', 'badiImplementations[2].filterValues:9']);
  assert.equal(JSON.parse(found.skeleton).badiImplementations[2].filterValues.length, 3);
});

test('over the budget, one item per array; past that, no skeleton; not JSON, none either', () => {
  const wide = JSON.stringify({ rows: Array.from({ length: 50 }, () => ({ text: 'x'.repeat(400) })) }, null, 2);
  const one = jsonSkeleton(wide, 1000)!;
  assert.equal(JSON.parse(one.skeleton).rows.length, 1);
  assert.equal(one.cut[0]!.kept, 1);
  assert.equal(jsonSkeleton(wide, 100), undefined);
  assert.equal(jsonSkeleton('<?xml version="1.0"?><x/>', 1000), undefined);
});

test('.jsonc comments are skipped for the skeleton and the line spans', () => {
  const text = '{\n  // a comment with [ and {\n  "a": [1, 2, 3, 4, 5, 6] /* trailing ] */\n}\n';
  const found = jsonSkeleton(text, 1000)!;
  assert.deepEqual(JSON.parse(found.skeleton), { a: [1, 2, 3] });
  assert.deepEqual(found.cut.map(array => [array.path, array.items, array.startLine, array.endLine]), [['a', 6, 3, 3]]);
});

test('jsonPathAt names the array item or object a line is in', () => {
  assert.equal(jsonPathAt(msag, 1), undefined);
  assert.equal(jsonPathAt(msag, 4), 'header');
  assert.equal(jsonPathAt(msag, 7), 'messages');
  assert.equal(jsonPathAt(msag, 9), 'messages[0] of 937');
  assert.equal(jsonPathAt(msag, 200), 'messages[48] of 937');
  const strings = '{\n  "names": [\n    "a\\"]",\n    "b"\n  ]\n}';
  assert.equal(jsonPathAt(strings, 4), 'names[1] of 2', 'brackets inside strings, and escaped quotes, do not count');
});
