import test from 'node:test';
import assert from 'node:assert/strict';
import { mentionPrefix, mentionSuggestions, narrowed, parseMention, mentionContext, mentionOutlineContext, mentionSize, attachedWhole, attachedRange, attachedOutline, attachedPartial, MENTION_ROWS, MENTION_LINES, MENTION_BYTES } from '../src/core/mention.ts';
import { readWindow } from '../src/core/read.ts';
import type { FoundObject } from '../src/core/objects.ts';

const rows: FoundObject[] = [
  { name: 'ZCL_FOO_BAR', type: 'CLAS/OC', typeName: 'Class', description: 'Bar' },
  { name: 'ZCL_FOO', type: 'CLAS/OC', typeName: 'Class', description: 'Foo' },
  { name: 'ZCL_FOO', type: 'CLAS/OC', typeName: 'Class', description: 'Foo' },
  { name: 'ZCL_FOO', type: 'DEVC/K', description: 'Package' },
  { name: 'ZCL_FOO                          CLAS', type: 'APIS/TYP', description: '' },
  { name: 'ZCL_FOA', type: 'CLAS/OC', description: '' },
];

test('an @abap: token with three name characters or more is completed; anything else is not', () => {
  assert.equal(mentionPrefix('@abap:zcl'), 'ZCL');
  assert.equal(mentionPrefix('@abap:/bobf/cl'), '/BOBF/CL');
  assert.equal(mentionPrefix('@abap:zc'), null);
  assert.equal(mentionPrefix('@abap:zcl_foo.clas'), null);
  assert.equal(mentionPrefix('abap:zcl'), null);
  assert.equal(mentionPrefix('@src/zcl'), null);
});

test('rows write @abap:<NAME>.<TYPE>, exact name first, without packages, API rows or duplicates', () => {
  assert.deepEqual(mentionSuggestions(rows, 'ZCL_FOO'), [
    { text: '@abap:ZCL_FOO.CLAS', label: 'ZCL_FOO.CLAS', description: 'Class · Foo' },
    { text: '@abap:ZCL_FOO_BAR.CLAS', label: 'ZCL_FOO_BAR.CLAS', description: 'Class · Bar' },
  ]);
  assert.deepEqual(mentionSuggestions(rows, 'ZCL_FO').map(row => row.text), ['@abap:ZCL_FOA.CLAS', '@abap:ZCL_FOO.CLAS', '@abap:ZCL_FOO_BAR.CLAS']);
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `ZCL_X${i}`, type: 'CLAS/OC', description: '' }));
  assert.equal(mentionSuggestions(many, 'ZCL').length, MENTION_ROWS);
});

test('a longer prefix is answered from a shorter one only when that list was complete', () => {
  assert.deepEqual(narrowed(rows, 'ZCL', 'ZCL_FOO_')?.map(row => row.name), ['ZCL_FOO_BAR']);
  assert.equal(narrowed(rows, 'ZCX', 'ZCL_FOO'), undefined);
  assert.equal(narrowed(undefined, 'ZCL', 'ZCL_FOO'), undefined);
  const full = Array.from({ length: 50 }, (_, i) => ({ name: `ZCL_X${i}`, type: 'CLAS/OC', description: '' }));
  assert.equal(narrowed(full, 'ZCL', 'ZCL_X1'), undefined);
});

test('a mention names the object, an optional line range, and drops trailing punctuation', () => {
  assert.deepEqual(parseMention('abap:ZCL_FOO.CLAS'), { path: 'abap:ZCL_FOO.CLAS', offset: 1, limit: null });
  assert.deepEqual(parseMention('abap:ZCL_FOO,'), { path: 'abap:ZCL_FOO', offset: 1, limit: null });
  assert.deepEqual(parseMention('abap:zcl_foo.clas.testclasses.abap#L10-20'), { path: 'abap:zcl_foo.clas.testclasses.abap', offset: 10, limit: 11 });
  assert.deepEqual(parseMention('abap:ZCL_FOO#L7'), { path: 'abap:ZCL_FOO', offset: 7, limit: 1 });
  assert.equal(parseMention('abap:ZCL_FOO#L9-3'), null);
  assert.equal(parseMention('abap:'), null);
});

test('the mention block says where the source is from and numbers the lines as Read does', () => {
  const window = readWindow('a\nb\nc\n', { offset: 2, limit: 2, allowLarge: false, budget: 32 * 1024 });
  const block = mentionContext('abap:ZCL_FOO', 'DEV_000_USER_EN', 'abap:/repotree-v1/DEV_000_USER_EN/x/zcl_foo.clas.abap', 'Version: saved = active', attachedRange(2, 3, '3 lines (1 KB)'), 'Lines: 2-3 of 3', window);
  assert.match(block, /^Mentioned @abap:ZCL_FOO: remote ABAP source \(DEV_000_USER_EN\)\.\nURI: abap:\/repotree-v1\//);
  assert.match(block, /\nAttached: lines 2-3 as mentioned, of 3 lines \(1 KB\)\.\n/);
  assert.match(block, /\n2\tb\n3\tc$/);
});

test('a mention attaches whole within 2,000 lines / 48 KiB; the summaries say what and why', () => {
  assert.equal(MENTION_LINES, 2000);
  assert.equal(MENTION_BYTES, 48 * 1024);
  assert.equal(mentionSize('x'.repeat(50 * 1024), 1306), '1,306 lines (50 KB)');
  assert.equal(mentionSize('x'.repeat(1_150_000), 29039), '29,039 lines (1.1 MB)');
  assert.deepEqual(attachedWhole('10 lines (1 KB)'), { kind: 'whole', summary: 'whole source, 10 lines (1 KB)' });
  assert.deepEqual(attachedOutline('29,039 lines (1.1 MB)'), { kind: 'outline', summary: 'outline, not source: 29,039 lines (1.1 MB) is over the 2,000 lines / 48 KiB a mention attaches whole' });
  assert.equal(attachedPartial(1, 1200, '3,000 lines (90 KB)', 'adt-dev returned no outline for it').summary,
    'lines 1-1200 only, of 3,000 lines (90 KB): over the 2,000 lines / 48 KiB a mention attaches whole, and adt-dev returned no outline for it');
});

test('the outline block says it is not source, that nothing counts as read, and how to get lines', () => {
  const block = mentionOutlineContext('abap:ZCL_BIG.CLAS', 'DEV_000_USER_EN', 'abap:/repotree-v1/DEV_000_USER_EN/x/zcl_big.clas.abap', 'Version: saved = active', attachedOutline('3,000 lines (90 KB)'), '2 symbols in x.');
  assert.deepEqual(block.split('\n'), [
    'Mentioned @abap:ZCL_BIG.CLAS: remote ABAP source (DEV_000_USER_EN).',
    'URI: abap:/repotree-v1/DEV_000_USER_EN/x/zcl_big.clas.abap',
    'Version: saved = active',
    'Attached: outline, not source: 3,000 lines (90 KB) is over the 2,000 lines / 48 KiB a mention attaches whole.',
    'No lines count as read for Edit. Read a body with offset/limit from the outline, or mention @abap:ZCL_BIG.CLAS#L<from>-<to>.',
    '', '2 symbols in x.',
  ]);
});
