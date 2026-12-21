import test from 'node:test';
import assert from 'node:assert/strict';
import { structuredPatch } from '../src/core/patch.ts';

const numbered = (count: number) => Array.from({ length: count }, (_, index) => `l${index + 1}`);

test('identical text has no hunks', () => {
  assert.deepEqual(structuredPatch('a\nb\n', 'a\nb\n'), []);
  assert.deepEqual(structuredPatch('', ''), []);
});

test('one changed line becomes one hunk with at most 3 context lines on each side', () => {
  const before = numbered(20), after = [...before];
  after[9] = 'CHANGED';
  assert.deepEqual(structuredPatch(before.join('\n'), after.join('\n')), [{
    oldStart: 7, oldLines: 7, newStart: 7, newLines: 7,
    lines: [' l7', ' l8', ' l9', '-l10', '+CHANGED', ' l11', ' l12', ' l13'],
  }]);
});

test('a custom context size is honoured', () => {
  const before = numbered(20), after = [...before];
  after[9] = 'CHANGED';
  assert.deepEqual(structuredPatch(before.join('\n'), after.join('\n'), 1), [{
    oldStart: 9, oldLines: 3, newStart: 9, newLines: 3, lines: [' l9', '-l10', '+CHANGED', ' l11'],
  }]);
  assert.deepEqual(structuredPatch(before.join('\n'), after.join('\n'), 0), [{
    oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, lines: ['-l10', '+CHANGED'],
  }]);
});

test('distant changes are still one hunk spanning everything in between', () => {
  const before = numbered(30), after = [...before];
  after[2] = 'A'; after[26] = 'B';
  const [hunk, ...rest] = structuredPatch(before.join('\n'), after.join('\n'));
  assert.equal(rest.length, 0);
  assert.equal(hunk!.oldStart, 1);
  assert.equal(hunk!.oldLines, 30, '2 leading context lines, lines 3-27 changed, 3 trailing context lines');
  assert.equal(hunk!.lines.filter(line => line[0] === '-').length, 25, 'every line between the first and last change is replaced');
  assert.equal(hunk!.lines.filter(line => line[0] === '+').length, 25);
});

test('insertion', () => {
  assert.deepEqual(structuredPatch('a\nb\nc', 'a\nb\nNEW\nc'), [{
    oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' a', ' b', '+NEW', ' c'],
  }]);
  const before = numbered(10), after = [...before.slice(0, 5), 'NEW', ...before.slice(5)];
  assert.deepEqual(structuredPatch(before.join('\n'), after.join('\n')), [{
    oldStart: 3, oldLines: 6, newStart: 3, newLines: 7, lines: [' l3', ' l4', ' l5', '+NEW', ' l6', ' l7', ' l8'],
  }]);
});

test('deletion', () => {
  assert.deepEqual(structuredPatch('a\nb\nOLD\nc', 'a\nb\nc'), [{
    oldStart: 1, oldLines: 4, newStart: 1, newLines: 3, lines: [' a', ' b', '-OLD', ' c'],
  }]);
  const before = numbered(10), after = before.filter(line => line !== 'l5');
  assert.deepEqual(structuredPatch(before.join('\n'), after.join('\n')), [{
    oldStart: 2, oldLines: 7, newStart: 2, newLines: 6, lines: [' l2', ' l3', ' l4', '-l5', ' l6', ' l7', ' l8'],
  }]);
});

test('change at the start has no leading context', () => {
  assert.deepEqual(structuredPatch('a\nb\nc\nd\ne', 'A\nb\nc\nd\ne'), [{
    oldStart: 1, oldLines: 4, newStart: 1, newLines: 4, lines: ['-a', '+A', ' b', ' c', ' d'],
  }]);
});

test('change at the end has no trailing context', () => {
  assert.deepEqual(structuredPatch('a\nb\nc\nd\ne', 'a\nb\nc\nd\nE'), [{
    oldStart: 2, oldLines: 4, newStart: 2, newLines: 4, lines: [' b', ' c', ' d', '-e', '+E'],
  }]);
});

test('whole-text replacement and an empty side', () => {
  assert.deepEqual(structuredPatch('a\nb', 'x\ny\nz'), [{
    oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: ['-a', '-b', '+x', '+y', '+z'],
  }]);
  assert.deepEqual(structuredPatch('', 'x'), [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-', '+x'] }]);
});

test('a added terminal newline shows as an empty added line', () => {
  assert.deepEqual(structuredPatch('a\nb', 'a\nb\n'), [{
    oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' a', ' b', '+'],
  }]);
});

test('adjacent repeated lines do not confuse the prefix/suffix split', () => {
  assert.deepEqual(structuredPatch('x\nx\nx', 'x\nx\nx\nx'), [{
    oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' x', ' x', ' x', '+x'],
  }]);
  assert.deepEqual(structuredPatch('x\nx\nx\nx', 'x\nx'), [{
    oldStart: 1, oldLines: 4, newStart: 1, newLines: 2, lines: [' x', ' x', '-x', '-x'],
  }]);
});
