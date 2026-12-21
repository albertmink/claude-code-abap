import test from 'node:test';
import assert from 'node:assert/strict';
import { snapCursor } from '../src/core/cursor.ts';

const LINE = '    result = me->get_value( key ).';

test('a column on a word stays where it is', () => {
  assert.deepEqual(snapCursor(LINE, 18), { character: 18, word: 'get_value', moved: false });
  assert.deepEqual(snapCursor(LINE, 4), { character: 4, word: 'result', moved: false });
});

test('the line start and white space move to the nearest word, the right one on a tie', () => {
  assert.deepEqual(snapCursor(LINE, 0), { character: 4, word: 'result', moved: true });
  assert.deepEqual(snapCursor(LINE, 10), { character: 9, word: 'result', moved: true });
  // Between "=" and "me": the blank at 12 is one from "me" (13) and three from "result" (ends 10).
  assert.deepEqual(snapCursor(LINE, 12), { character: 13, word: 'me', moved: true });
  assert.deepEqual(snapCursor('a  b', 1), { character: 0, word: 'a', moved: true });
  assert.deepEqual(snapCursor('a  b', 2), { character: 3, word: 'b', moved: true });
});

test('ABAP word rule: - ~ > / end a word, $ and digits are part of it', () => {
  assert.equal(snapCursor('ls_data-field = 1.', 6).word, 'ls_data');
  assert.equal(snapCursor('ls_data-field = 1.', 8).word, 'field');
  assert.equal(snapCursor('ls_data-field = 1.', 7).word, 'field');
  assert.equal(snapCursor('cl_x=>meth( ).', 4).word, 'cl_x');
  assert.equal(snapCursor('intf~meth( ).', 3).word, 'intf');
  assert.equal(snapCursor('intf~meth( ).', 4).word, 'meth');
  assert.equal(snapCursor('x = $tmp1.', 4).word, '$tmp1');
});

test('the end of the line moves back onto the last word; past it is refused', () => {
  const line = 'CLASS zcl_foo';
  assert.deepEqual(snapCursor(line, line.length), { character: 12, word: 'zcl_foo', moved: true });
  assert.throws(() => snapCursor(line, line.length + 1), /character 15 is past the end of the line \(13 characters\)/);
  assert.throws(() => snapCursor('   .', 1), /no identifier/);
});

test('a query naming a word on the line wins, at its occurrence nearest the column', () => {
  assert.deepEqual(snapCursor(LINE, 0, 'get_value'), { character: 17, word: 'get_value', moved: true });
  assert.deepEqual(snapCursor(LINE, 4, 'KEY'), { character: 28, word: 'key', moved: true });
  assert.deepEqual(snapCursor('a = b + a.', 8, 'a'), { character: 8, word: 'a', moved: false });
  assert.deepEqual(snapCursor('a = b + a.', 6, 'a'), { character: 8, word: 'a', moved: true });
  // A query not on the line is ignored.
  assert.deepEqual(snapCursor(LINE, 0, 'other'), { character: 4, word: 'result', moved: true });
});

test('a keyword is not an identifier: the cursor moves to the nearest name, unless the line has only keywords', () => {
  assert.deepEqual(snapCursor('class cl_seef_aff_objecthandler_enho definition', 0), { character: 6, word: 'cl_seef_aff_objecthandler_enho', moved: true });
  assert.deepEqual(snapCursor('  METHOD run.', 4), { character: 9, word: 'run', moved: true });
  assert.deepEqual(snapCursor('  ENDMETHOD.', 4), { character: 4, word: 'ENDMETHOD', moved: false });
});

test('a keyword inside a statement may be a name: the cursor on it stays', () => {
  assert.deepEqual(snapCursor('    result = get_value( key ).', 24), { character: 24, word: 'key', moved: false });
  assert.deepEqual(snapCursor('    value = line + 1.', 5), { character: 5, word: 'value', moved: false });
  assert.deepEqual(snapCursor('    ls_x-key = 1.', 10), { character: 10, word: 'key', moved: false });
  // Never names anywhere: TYPE, REF TO move to the name next to them.
  assert.deepEqual(snapCursor('    DATA x TYPE REF TO cl_foo.', 12), { character: 9, word: 'x', moved: true });
  assert.deepEqual(snapCursor('    DATA x TYPE REF TO cl_foo.', 21), { character: 23, word: 'cl_foo', moved: true });
});

test('a /NS/ namespace belongs to its name; a lone slash is no word', () => {
  assert.deepEqual(snapCursor('/namespace/class', 10), { character: 10, word: '/namespace/class', moved: false });
  assert.deepEqual(snapCursor('  x = /ns/cl_foo=>run( ).', 6), { character: 6, word: '/ns/cl_foo', moved: false });
  assert.deepEqual(snapCursor('  WRITE / 1.', 8), { character: 10, word: '1', moved: true });
  assert.equal(snapCursor('  <fs>-comp = @data(x).', 3).word, 'fs');
});
