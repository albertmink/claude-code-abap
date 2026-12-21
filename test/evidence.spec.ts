// evidence.ts: snapshot-hash Edit evidence (replaces abap-lsp inspection.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Evidence, replacementRanges, sha256, wholeFile } from '../src/core/evidence.ts';
import { replacedRanges as replaced } from '../src/core/evidence.ts';

const uri = 'abap:/repotree-v1/D/src/zcl_a.clas.abap';
const source = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n') + '\n';

test('sha256 is the lowercase hex digest of the UTF-8 text', async () => {
  assert.equal(await sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(await sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(await sha256('é'), await sha256('e'));
});

test('replacementRanges: a single occurrence gives its line range', () => {
  assert.deepEqual(replacementRanges(source, 'line 7'), [[7, 7]]);
  assert.deepEqual(replacementRanges(source, 'line 7\nline 8'), [[7, 8]]);
  assert.deepEqual(replacementRanges('a\nb\nc', 'a\nb\nc'), [[1, 3]]);
  assert.deepEqual(replacementRanges(source, 'ne 7\nline 8\nli'), [[7, 9]]);
});

test('replacementRanges: a trailing newline belongs to the line it ends', () => {
  assert.deepEqual(replacementRanges('a\nb\nc\n', 'b\n'), [[2, 2]]);
  assert.deepEqual(replacementRanges('a\nb\nc\n', 'b\nc\n'), [[2, 3]]);
  assert.deepEqual(replacementRanges('a\nb\nc\n', 'c\n'), [[3, 3]]);
  assert.deepEqual(replacementRanges('a\nb\nc\n', '\n'), [[1, 1], [2, 2], [3, 3]]);
  // A leading newline reaches into the line before it... and belongs to it.
  assert.deepEqual(replacementRanges('a\nb\nc\n', '\nb'), [[1, 2]]);
  assert.deepEqual(replacementRanges('a\n\nb\n', '\n\n'), [[1, 2]]);
});

test('replacementRanges: every non-overlapping occurrence is reported in order', () => {
  assert.deepEqual(replacementRanges('x\nx\nx', 'x'), [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(replacementRanges('x x\ny\nx', 'x'), [[1, 1], [1, 1], [3, 3]], 'two on the same line');
  assert.deepEqual(replacementRanges('aaaa', 'aa'), [[1, 1], [1, 1]], 'occurrences do not overlap');
  assert.deepEqual(replacementRanges('aaa', 'aa'), [[1, 1]]);
  assert.deepEqual(replacementRanges('a\nb\na\nb\n', 'a\nb'), [[1, 2], [3, 4]]);
  assert.deepEqual(replacementRanges(source, 'line 1'), [[1, 1], [10, 10], [11, 11], [12, 12], [13, 13], [14, 14], [15, 15], [16, 16], [17, 17], [18, 18], [19, 19]]);
});

test('replacementRanges: no match and the empty old_string', () => {
  assert.deepEqual(replacementRanges(source, 'nothing'), []);
  assert.deepEqual(replacementRanges('', 'x'), []);
  assert.deepEqual(replacementRanges(source, ''), []);
  assert.deepEqual(replacementRanges('', ''), [[1, 0]]);
});

test('Evidence.require: nothing shown yet', async () => {
  const evidence = new Evidence();
  await assert.rejects(evidence.require(uri, source, [[7, 7]]), /Nothing of this object has been shown yet\. Read \(or Grep\) lines 7 before editing\./);
  await assert.rejects(evidence.require(uri, source, [[7, 9], [12, 12]]), /lines 7-9, 12 before editing/);
});

test('Evidence.require: shown lines pass, others fail with the first uncovered line', async () => {
  const evidence = new Evidence();
  await evidence.record(uri, source, 5, 10);
  await evidence.require(uri, source, [[5, 10]]);
  await evidence.require(uri, source, [[6, 6]]);
  await evidence.require(uri, source, [[5, 5], [10, 10]]);
  await assert.rejects(evidence.require(uri, source, [[4, 6]]), /old_string reaches beyond the lines shown \(line 4 was not shown\)\. Read lines 4-6 before editing/);
  await assert.rejects(evidence.require(uri, source, [[8, 12]]), /line 11 was not shown/);
  await assert.rejects(evidence.require(uri, source, [[1, 2], [7, 7]]), /line 1 was not shown/);
  await assert.rejects(evidence.require(uri, source, [[7, 7], [20, 20]]), /line 20 was not shown/);
});

test('Evidence.require: coverage may span several shown ranges, in any order', async () => {
  const evidence = new Evidence();
  await evidence.record(uri, source, 6, 10);
  await evidence.record(uri, source, 1, 5);
  await evidence.require(uri, source, [[3, 8]]);
  await evidence.require(uri, source, [[1, 10]]);
  await evidence.record(uri, source, 8, 14);
  await evidence.require(uri, source, [[1, 14]]);
  await assert.rejects(evidence.require(uri, source, [[1, 15]]), /line 15 was not shown/);
});

test('Evidence.require: a gap between ranges is reported at its first line', async () => {
  const evidence = new Evidence();
  await evidence.record(uri, source, 1, 3);
  await evidence.record(uri, source, 5, 8);
  await assert.rejects(evidence.require(uri, source, [[3, 6]]), /line 4 was not shown/);
  await evidence.require(uri, source, [[1, 3], [5, 8]]);
});

test('Evidence.require: overlapping and nested ranges cover as expected', async () => {
  const evidence = new Evidence();
  await evidence.record(uri, source, 1, 10);
  await evidence.record(uri, source, 3, 4);
  await evidence.record(uri, source, 9, 12);
  await evidence.require(uri, source, [[1, 12]]);
});

test('Evidence.require: any change anywhere makes the evidence stale and drops the entry', async () => {
  const evidence = new Evidence();
  await evidence.record(uri, source, 1, 20);
  for (const changed of [source.replace('line 20', 'line twenty'), source + 'more\n', source.replace('line 1\n', ''), 'x' + source, source.slice(0, -1)]) {
    await evidence.record(uri, source, 1, 20);
    await assert.rejects(evidence.require(uri, changed, [[7, 7]]), /The saved source changed since it was shown\. Read lines 7 again before editing; nothing was saved\./);
    // The stale entry is dropped: even the original source is not shown any more.
    await assert.rejects(evidence.require(uri, source, [[7, 7]]), /Nothing of this object has been shown yet/);
  }
});

test('Evidence.record on changed source starts over with the new snapshot only', async () => {
  const evidence = new Evidence();
  const changed = source.replace('line 3\n', 'line three\n');
  await evidence.record(uri, source, 1, 5);
  await evidence.record(uri, changed, 10, 12);
  await assert.rejects(evidence.require(uri, source, [[10, 12]]), /changed since it was shown/);
  await evidence.record(uri, changed, 10, 12);
  await assert.rejects(evidence.require(uri, changed, [[1, 5]]), /line 1 was not shown/, 'ranges of the old snapshot are gone');
  await evidence.require(uri, changed, [[10, 12]]);
});

test('Evidence is kept per object; delete and clear forget it', async () => {
  const evidence = new Evidence();
  const other = uri.replace('zcl_a', 'zcl_b');
  await evidence.record(uri, source, 1, 20);
  await evidence.record(other, 'other\n', 1, 1);
  await evidence.require(uri, source, [[1, 20]]);
  await evidence.require(other, 'other\n', [[1, 1]]);
  evidence.delete(uri);
  await assert.rejects(evidence.require(uri, source, [[1, 1]]), /Nothing of this object/);
  await evidence.require(other, 'other\n', [[1, 1]]);
  evidence.clear();
  await assert.rejects(evidence.require(other, 'other\n', [[1, 1]]), /Nothing of this object/);
});

test('whole-file evidence via wholeFile()', async () => {
  assert.deepEqual(wholeFile(source), [[1, 20]]);
  assert.deepEqual(wholeFile('a\nb'), [[1, 2]]);
  assert.deepEqual(wholeFile('a\n\n'), [[1, 2]]);
  assert.deepEqual(wholeFile(''), [[1, 0]]);
  const evidence = new Evidence();
  await evidence.record(uri, source, 1, 10);
  await assert.rejects(evidence.require(uri, source, wholeFile(source)), /line 11 was not shown/);
  await evidence.record(uri, source, 11, 20);
  await evidence.require(uri, source, wholeFile(source));
  // An empty file needs recorded evidence, but then any (empty) range passes.
  const empty = new Evidence();
  await assert.rejects(empty.require(uri, '', wholeFile('')), /Nothing of this object/);
  await empty.record(uri, '', 1, 0);
  await empty.require(uri, '', wholeFile(''));
  await empty.require(uri, '', replacementRanges('', ''));
});

test('the number of objects is bounded (least recently recorded is evicted)', async () => {
  const evidence = new Evidence();
  const name = (index: number) => `abap:/repotree-v1/D/src/o${index}.clas.abap`;
  for (let index = 0; index < 128; index++) await evidence.record(name(index), 'x\n', 1, 1);
  await evidence.record(name(0), 'x\n', 1, 1); // refreshed: now the most recent
  await evidence.record(name(128), 'x\n', 1, 1);
  await assert.rejects(evidence.require(name(1), 'x\n', [[1, 1]]), /Nothing of this object/);
  await evidence.require(name(0), 'x\n', [[1, 1]]);
  await evidence.require(name(128), 'x\n', [[1, 1]]);
  await evidence.require(name(2), 'x\n', [[1, 1]]);
});

test('the number of ranges per object is bounded (oldest dropped)', async () => {
  const evidence = new Evidence();
  const content = Array.from({ length: 300 }, (_, index) => `l${index}`).join('\n');
  for (let line = 1; line <= 257; line++) await evidence.record(uri, content, line, line);
  await assert.rejects(evidence.require(uri, content, [[1, 1]]), /line 1 was not shown/);
  await evidence.require(uri, content, [[2, 257]]);
});

test('a save invalidates shown lines and the refusal names the save', async () => {
  const evidence = new Evidence();
  await evidence.record('u', 'a\nb', 1, 2);
  evidence.invalidate('u');
  await assert.rejects(evidence.require('u', 'a\nb', [[1, 1]]), /saved since its lines were last shown/);
  await evidence.record('u', 'a\nb', 1, 2);
  await evidence.require('u', 'a\nb', [[1, 1]]);
});

test('replacedRanges gives the lines new_string occupies after the replacement', () => {
  const before = 'a\nOLD\nb\nOLD\nc';
  assert.deepEqual(replaced(before, 'OLD', 'NEW', false), [[2, 2]]);
  assert.deepEqual(replaced(before, 'OLD', 'NEW', true), [[2, 2], [4, 4]]);
  // A longer replacement shifts later occurrences down.
  assert.deepEqual(replaced(before, 'OLD', 'X\nY\nZ', true), [[2, 4], [6, 8]]);
  // A replacement that removes lines pulls later ones up.
  assert.deepEqual(replaced('a\nb\nc\nb\nc', 'b\nc', 'q', true), [[2, 2], [3, 3]]);
  // Deleting text keeps the line it sat on.
  assert.deepEqual(replaced('x OLD y', 'OLD ', '', false), [[1, 1]]);
  assert.deepEqual(replaced('abc', 'zz', 'y', false), []);
});
