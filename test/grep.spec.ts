// Ported from abap-lsp test/grep.test.mjs, rewritten against grepOptions + grepSource.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_HEAD_LIMIT, GREP_CHARS, findMatches, grepOptions, grepSource } from '../src/core/grep.ts';

const uri = 'abap:/repotree-v1/TEST_000_USER_EN/System%20Library/SEO/oo.msag.json';

const source = Array.from({ length: 20 }, (_, index) => `line ${index + 1}${index + 1 === 7 ? ' TARGET' : ''}${index + 1 === 9 ? ' target' : ''}`).join('\n') + '\n';
const grep = (input: Record<string, unknown>, content: string = source) => grepSource(content, uri, grepOptions({ pattern: 'x', ...input }));

test('content mode is the default, with ripgrep-style numbered lines and context', () => {
  const options = grepOptions({ pattern: 'TARGET', '-i': false, '-A': 1, '-B': 1 });
  assert.equal(options.mode, 'content');
  assert.equal(options.explicitMode, false);
  const outcome = grepSource(source, uri, options);
  assert.deepEqual(outcome.result, { mode: 'content', numFiles: 0, filenames: [], content: '6-line 6\n7:line 7 TARGET\n8-line 8', numLines: 3, totalLines: 3 });
  assert.equal(outcome.matchingLines, 1);
  assert.equal(outcome.totalLines, 20);
  assert.deepEqual(outcome.blocks, [[6, 8]]);
  assert.equal(outcome.cut, false);
  assert.equal(outcome.totalItems, 3);
  assert.equal(outcome.deliveredItems, 3);
});

test('an explicit output_mode is flagged as explicit', () => {
  assert.equal(grepOptions({ pattern: 'x', output_mode: 'content' }).explicitMode, true);
  assert.equal(grepOptions({ pattern: 'x', output_mode: 'count' }).explicitMode, true);
});

test('overlapping context merges; distant blocks are separated by --; -i and -n false work', () => {
  const merged = grep({ pattern: 'target', '-i': true, '-C': 1 });
  assert.equal(merged.result.content, '6-line 6\n7:line 7 TARGET\n8-line 8\n9:line 9 target\n10-line 10');
  assert.deepEqual(merged.blocks, [[6, 10]]);
  const split = grep({ pattern: 'line (2|19)$', context: 1 });
  assert.equal(split.result.content, '1-line 1\n2:line 2\n3-line 3\n--\n18-line 18\n19:line 19\n20-line 20');
  assert.deepEqual(split.blocks, [[1, 3], [18, 20]], 'the -- separator splits the shown blocks');
  assert.equal(split.result.numLines, 7, 'the separator is an output item');
  const plain = grep({ pattern: 'TARGET', '-i': false, '-n': false });
  assert.equal(plain.result.content, 'line 7 TARGET');
  const only = grep({ pattern: 'T\\w+', '-i': false, '-o': true });
  assert.equal(only.result.content, '7:TARGET');
});

test('case-insensitive by default; -i: false keeps exact case', () => {
  assert.equal(grep({ pattern: 'target' }).matchingLines, 2);
  assert.equal(grep({ pattern: 'TARGET' }).matchingLines, 2);
  assert.equal(grep({ pattern: 'target', '-i': true }).matchingLines, 2);
  assert.equal(grep({ pattern: 'target', '-i': false }).matchingLines, 1);
  assert.equal(grep({ pattern: 'TARGET', '-i': false }).matchingLines, 1);
});

test('a leading (?i) is accepted as case-insensitive, even with -i: false', () => {
  assert.equal(grep({ pattern: '(?i)target', '-i': false }).matchingLines, 2);
  assert.equal(grepOptions({ pattern: '(?i)TARGET' }).regex.source, 'TARGET');
  assert.throws(() => grepOptions({ pattern: '(?i)' }), /non-empty pattern/);
});

test('adjacent matches without context form one block and no separator', () => {
  const outcome = grep({ pattern: 'line (3|4)$' });
  assert.equal(outcome.result.content, '3:line 3\n4:line 4');
  assert.deepEqual(outcome.blocks, [[3, 4]]);
});

test('separators appear only when a context option was given', () => {
  assert.equal(grep({ pattern: 'line (2|19)$' }).result.content, '2:line 2\n19:line 19');
  assert.equal(grep({ pattern: 'line (2|19)$', '-A': 0 }).result.content, '2:line 2\n19:line 19');
  assert.equal(grep({ pattern: 'line (2|19)$', '-A': 1 }).result.content, '2:line 2\n3-line 3\n--\n19:line 19\n20-line 20');
});

test('-B and -A work independently; context applies to both sides', () => {
  assert.equal(grep({ pattern: 'line 10$', '-B': 2 }).result.content, '8-line 8\n9-line 9 target\n10:line 10');
  assert.equal(grep({ pattern: 'line 10$', '-A': 2 }).result.content, '10:line 10\n11-line 11\n12-line 12');
  assert.equal(grep({ pattern: 'line 10$', context: 1 }).result.content, '9-line 9 target\n10:line 10\n11-line 11');
  assert.equal(grep({ pattern: 'line 10$', '-C': 1, '-B': 3 }).result.content, '9-line 9 target\n10:line 10\n11-line 11', '-C wins over -A/-B');
});

test('context is clamped at the file start and end', () => {
  assert.equal(grep({ pattern: 'line 1$', '-B': 5 }).result.content, '1:line 1');
  assert.equal(grep({ pattern: 'line 20$', '-A': 5 }).result.content, '20:line 20');
});

test('without line numbers, context lines and matches are bare text', () => {
  assert.equal(grep({ pattern: 'TARGET', '-i': false, '-n': false, '-A': 1 }).result.content, 'line 7 TARGET\nline 8');
});

test('-o emits every match part per line and is not edit evidence', () => {
  const outcome = grep({ pattern: 'e', '-o': true }, 'free tree\nnone\nxyz\n');
  assert.equal(outcome.result.content, '1:e\n1:e\n1:e\n1:e\n2:e');
  assert.equal(outcome.matchingLines, 2);
  assert.deepEqual(outcome.blocks, []);
  assert.equal(grep({ pattern: 'TARGET', '-o': true }).blocks.length, 0);
  assert.equal(grep({ pattern: 'e', '-o': true, '-n': false }, 'free\n').result.content, 'e\ne');
});

test('multiline matches span lines', () => {
  const outcome = grep({ pattern: 'TARGET.line 8', multiline: true });
  assert.equal(outcome.result.content, '7:line 7 TARGET\n8:line 8');
  assert.equal(outcome.matchingLines, 2);
  assert.deepEqual(outcome.blocks, [[7, 8]]);
  // Without multiline, a pattern cannot cross a line break.
  assert.equal(grep({ pattern: 'TARGET.line 8' }).matchingLines, 0);
  // With multiline, ^ and $ anchor at line borders.
  assert.equal(grep({ pattern: '^line 1$', multiline: true }).result.content, '1:line 1');
});

test('multiline -o reports the matched text once, on its first line', () => {
  const outcome = grep({ pattern: 'TARGET\\nline 8', multiline: true, '-o': true });
  assert.equal(outcome.result.content, '7:TARGET\nline 8');
  assert.equal(outcome.matchingLines, 2);
});

test('empty matches select lines, except under -o', () => {
  assert.equal(grep({ pattern: '^', 'head_limit': 0 }, 'a\nb\n').result.content, '1:a\n2:b');
  assert.equal(grep({ pattern: '^', '-o': true }, 'a\nb\n').result.content, '');
  assert.equal(grep({ pattern: '^', '-o': true, multiline: true }, 'a\nb\n').matchingLines, 0);
});

test('findMatches maps one-based lines to their matched parts', () => {
  const matches = findMatches(['ab ab', 'cd', 'ab'], grepOptions({ pattern: 'ab' }));
  assert.deepEqual([...matches], [[1, ['ab', 'ab']], [3, ['ab']]]);
});

test('invalid pattern, glob, type and output_mode are rejected', () => {
  assert.throws(() => grepOptions({ pattern: '(' }), /JavaScript regular expression/);
  assert.throws(() => grepOptions({ pattern: 'x', glob: '*.abap' }), /exactly one ABAP object/);
  assert.throws(() => grepOptions({ pattern: 'x', type: 'js' }), /exactly one ABAP object/);
  assert.throws(() => grepOptions({ pattern: 'x', output_mode: 'bogus' }), /output_mode must be one of content, files_with_matches, count/);
  assert.throws(() => grepOptions({}), /non-empty pattern/);
  assert.throws(() => grepOptions({ pattern: '' }), /non-empty pattern/);
  assert.throws(() => grepOptions({ pattern: 5 }), /non-empty pattern/);
});

test('numeric and boolean options are validated', () => {
  for (const key of ['-A', '-B', '-C', 'context', 'head_limit', 'offset']) {
    for (const bad of [-1, 1.5, '2', NaN]) assert.throws(() => grepOptions({ pattern: 'x', [key]: bad }), new RegExp(`${key} must be a whole number of 0 or more`), `${key}=${String(bad)}`);
    assert.doesNotThrow(() => grepOptions({ pattern: 'x', [key]: null }));
  }
  for (const key of ['-i', '-n', '-o', 'multiline']) {
    assert.throws(() => grepOptions({ pattern: 'x', [key]: 'true' }), new RegExp(`${key} must be a boolean`));
  }
  const defaults = grepOptions({ pattern: 'x' });
  assert.deepEqual({ ...defaults, regex: undefined }, {
    mode: 'content', explicitMode: false, before: 0, after: 0, contextBreaks: false, lineNumbers: true,
    ignoreCase: true, onlyMatching: false, multiline: false, headLimit: undefined, offset: 0, regex: undefined,
  });
});

test('count and files_with_matches modes mirror native Grep and record no blocks', () => {
  const counted = grep({ pattern: 'line 1', output_mode: 'count' });
  assert.deepEqual(counted.result, { mode: 'count', numFiles: 1, filenames: [], content: `${uri}:11`, numMatches: 11 });
  assert.deepEqual(counted.blocks, []);
  assert.equal(counted.matchingLines, 11);
  assert.equal(counted.totalLines, 20);
  const files = grep({ pattern: 'TARGET', output_mode: 'files_with_matches' });
  // totalFiles, as native sets it: the matching files before offset and head_limit.
  assert.deepEqual(files.result, { mode: 'files_with_matches', filenames: [uri], numFiles: 1, totalFiles: 1 });
  assert.deepEqual(files.blocks, []);
  const none = grep({ pattern: 'nothing', output_mode: 'files_with_matches' });
  assert.deepEqual(none.result, { mode: 'files_with_matches', filenames: [], numFiles: 0, totalFiles: 0 });
  const noneCount = grep({ pattern: 'nothing', output_mode: 'count' });
  assert.deepEqual(noneCount.result, { mode: 'count', numFiles: 0, filenames: [], content: '', numMatches: 0 });
});

test('a non-zero offset skips the single file in files_with_matches and count', () => {
  assert.deepEqual(grep({ pattern: 'TARGET', output_mode: 'files_with_matches', offset: 1 }).result, { mode: 'files_with_matches', filenames: [], numFiles: 0, totalFiles: 1 });
  const counted = grep({ pattern: 'TARGET', '-i': false, output_mode: 'count', offset: 1 });
  assert.equal(counted.result.content, '');
  assert.equal(counted.result.numFiles, 1);
  assert.equal(counted.result.numMatches, 1);
});

test('no match gives empty content', () => {
  const outcome = grep({ pattern: 'nothing' });
  assert.deepEqual(outcome.result, { mode: 'content', numFiles: 0, filenames: [], content: '', numLines: 0, totalLines: 0 });
  assert.equal(outcome.matchingLines, 0);
  assert.deepEqual(outcome.blocks, []);
});

test('empty source has no lines and no matches', () => {
  const outcome = grep({ pattern: 'x' }, '');
  assert.equal(outcome.totalLines, 0);
  assert.equal(outcome.matchingLines, 0);
  assert.equal(outcome.result.content, '');
});

test('the terminal newline does not create a phantom last line', () => {
  assert.equal(grep({ pattern: '^$' }, 'a\nb\n').matchingLines, 0);
  assert.equal(grep({ pattern: '^$' }, 'a\nb\n\n').matchingLines, 1);
  assert.equal(grep({ pattern: 'b' }, 'a\nb').totalLines, 2);
});

test('head_limit and offset page whole output items', () => {
  const first = grep({ pattern: 'line', head_limit: 5 });
  assert.equal(first.result.numLines, 5);
  assert.equal(first.result.appliedLimit, 5);
  assert.equal(first.result.totalLines, 20);
  assert.equal(first.totalItems, 20);
  assert.equal(first.deliveredItems, 5);
  assert.equal(first.matchingLines, 20);
  assert.deepEqual(first.blocks, [[1, 5]]);
  assert.ok(!('appliedOffset' in first.result));
  const next = grep({ pattern: 'line', head_limit: 5, offset: 5 });
  assert.equal((next.result.content ?? '').split('\n')[0], '6:line 6');
  assert.equal(next.result.appliedOffset, 5);
  assert.equal(next.result.appliedLimit, 5);
  assert.deepEqual(next.blocks, [[6, 10]]);
  const last = grep({ pattern: 'line', head_limit: 5, offset: 15 });
  assert.equal(last.result.numLines, 5);
  assert.ok(!('appliedLimit' in last.result), 'nothing remains beyond the page, so no limit was applied');
  assert.equal(last.result.appliedOffset, 15);
  const beyond = grep({ pattern: 'line', offset: 100 });
  assert.equal(beyond.result.content ?? '', '');
  assert.deepEqual(beyond.blocks, []);
});

test('head_limit 0 is unlimited; the default limit is DEFAULT_HEAD_LIMIT', () => {
  assert.equal(DEFAULT_HEAD_LIMIT, 250);
  const many = Array.from({ length: 300 }, (_, index) => `r${index + 1}`).join('\n');
  const limited = grep({ pattern: 'r' }, many);
  assert.equal(limited.result.numLines, 250);
  assert.equal(limited.result.appliedLimit, 250);
  assert.equal(limited.result.totalLines, 300);
  assert.deepEqual(limited.blocks, [[1, 250]]);
  const unlimited = grep({ pattern: 'r', head_limit: 0 }, many);
  assert.equal(unlimited.result.numLines, 300);
  assert.ok(!('appliedLimit' in unlimited.result));
  assert.equal(grep({ pattern: 'r', head_limit: 0, offset: 290 }, many).result.numLines, 10);
});

test('head_limit counts the -- separators as items', () => {
  const outcome = grep({ pattern: 'line (2|19)$', context: 1, head_limit: 4 });
  assert.equal(outcome.result.content, '1-line 1\n2:line 2\n3-line 3');
  assert.equal(outcome.result.numLines, 3, 'a trailing separator is not delivered');
  assert.equal(outcome.deliveredItems, 3);
  assert.equal(outcome.result.appliedLimit, 4);
  assert.equal(outcome.totalItems, 7);
});

test('a page never starts or ends with a separator', () => {
  // items: 1, 2, 3, --, 18, 19, 20; offset skips items.
  const trailing = grep({ pattern: 'line (2|19)$', context: 1, offset: 2, head_limit: 2 });
  assert.equal(trailing.result.content, '3-line 3', 'a trailing separator is dropped');
  const leading = grep({ pattern: 'line (2|19)$', context: 1, offset: 3, head_limit: 2 });
  assert.equal(leading.result.content, '18-line 18', 'a leading separator is dropped');
  assert.deepEqual(leading.blocks, [[18, 18]]);
});

test('the inline character budget cuts at whole output lines', () => {
  const wide = Array.from({ length: 50 }, () => 'x'.repeat(1000)).join('\n');
  const capped = grep({ pattern: 'x', head_limit: 0 }, wide);
  assert.ok((capped.result.content ?? '').length <= GREP_CHARS);
  const lines = (capped.result.content ?? '').split('\n');
  assert.ok(lines.every(line => /^\d+:x{1000}$/.test(line)), 'never cuts inside a line');
  assert.equal(capped.cut, true);
  assert.equal(capped.deliveredItems, lines.length);
  assert.equal(capped.result.numLines, lines.length);
  assert.equal(capped.totalItems, 50);
  assert.equal(capped.result.totalLines, 50);
  assert.equal(capped.result.appliedLimit, lines.length);
  assert.deepEqual(capped.blocks, [[1, lines.length]], 'only delivered lines are evidence');
  assert.equal(lines.length, 19); // 19 * 1004 chars + 18 newlines <= 20000 < 20 * 1004 + 19
  const fits = grep({ pattern: 'x', head_limit: 0 }, Array.from({ length: 19 }, () => 'x'.repeat(1000)).join('\n'));
  assert.equal(fits.cut, false);
  assert.ok(!('appliedLimit' in fits.result));
});

test('-o parts are not evidence even when whole lines match', () => {
  assert.deepEqual(grep({ pattern: 'line 7 TARGET', '-o': true }).blocks, []);
  assert.deepEqual(grep({ pattern: 'line 7 TARGET' }).blocks, [[7, 7]]);
});

test('shown Grep blocks merge adjacent items and keep gaps apart', () => {
  assert.deepEqual(grep({ pattern: 'TARGET|target', '-C': 1 }).blocks, [[6, 10]]);
  assert.deepEqual(grep({ pattern: 'TARGET|target' }).blocks, [[7, 7], [9, 9]]);
  assert.deepEqual(grep({ pattern: 'TARGET|target', '-C': 1, offset: 0, head_limit: 3 }).blocks, [[6, 8]]);
});
