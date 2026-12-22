// read.ts slices a full source snapshot (no paging). Edge cases borrowed from abap-lsp test/read.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_READ_LINES, LARGE_READ_BYTES, READ_BYTES, readMetadata, readOptions, readWindow } from '../src/core/read.ts';
import { sourceLines } from '../src/core/lines.ts';

const numbered = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n') + '\n';
const read = (content: string, input: Record<string, unknown> = {}) => {
  const options = readOptions(input);
  const window = readWindow(content, options);
  return { options, window, metadata: readMetadata(window, options) };
};
const bytes = (text: string) => new TextEncoder().encode(text).length;

test('constants: 200 lines, 32 KiB and 256 KiB budgets', () => {
  assert.equal(DEFAULT_READ_LINES, 200);
  assert.equal(READ_BYTES, 32768);
  assert.equal(LARGE_READ_BYTES, 262144);
});

test('readOptions defaults to offset 1, 200 lines and the small budget', () => {
  assert.deepEqual(readOptions({}), { offset: 1, limit: 200, allowLarge: false, budget: READ_BYTES });
  assert.deepEqual(readOptions({ offset: 5, limit: 7 }), { offset: 5, limit: 7, allowLarge: false, budget: READ_BYTES });
  assert.deepEqual(readOptions({ allow_large: false }), { offset: 1, limit: 200, allowLarge: false, budget: READ_BYTES });
});

test('allow_large without a limit reads to EOF; an explicit limit stays binding', () => {
  assert.deepEqual(readOptions({ allow_large: true }), { offset: 1, limit: null, allowLarge: true, budget: LARGE_READ_BYTES });
  assert.deepEqual(readOptions({ allow_large: true, limit: 50, offset: 3 }), { offset: 3, limit: 50, allowLarge: true, budget: LARGE_READ_BYTES });
  const file = numbered(1000);
  assert.equal(read(file, { allow_large: true, offset: 10 }).window.end, 1000);
  assert.equal(read(file, { allow_large: true, offset: 10 }).window.eof, true);
  assert.equal(read(file, { allow_large: true, limit: 5 }).window.end, 5);
});

test('readOptions validates offset, limit and allow_large', () => {
  for (const bad of [0, -1, 1.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => readOptions({ offset: bad }), /offset and limit must be positive one-based integers/, `offset ${String(bad)}`);
  }
  // null counts as absent, like an omitted limit.
  assert.equal(readOptions({ limit: null }).limit, 200);
  assert.equal(readOptions({ offset: null }).offset, 1);
  for (const bad of [0, -1, 1.5, '1', NaN, Infinity]) {
    assert.throws(() => readOptions({ limit: bad }), /offset and limit must be positive one-based integers/, `limit ${String(bad)}`);
  }
  for (const bad of ['true', 1, null]) assert.throws(() => readOptions({ allow_large: bad }), /allow_large must be a boolean/);
});

test('the default window is 200 lines with a line-limit continuation', () => {
  const { window, metadata } = read(numbered(450));
  assert.equal(window.start, 1);
  assert.equal(window.end, 200);
  assert.equal(window.totalLines, 450);
  assert.equal(window.lines.length, 200);
  assert.equal(window.eof, false);
  assert.equal(window.cause, 'line limit');
  assert.ok(!window.content.endsWith('\n'), 'no terminal newline before EOF');
  assert.equal(metadata, 'Lines: 1-200 of 450\nStatus: partial window (line limit); more source follows\nContinue: offset=201, limit=200');
});

test('a small file is a complete file', () => {
  const { window, metadata } = read('a\nb\nc\n');
  assert.deepEqual(window, { start: 1, end: 3, totalLines: 3, lines: ['a', 'b', 'c'], content: 'a\nb\nc\n', eof: true, cause: undefined });
  assert.equal(metadata, 'Lines: 1-3 of 3\nStatus: complete file');
});

test('a limit that lands exactly on EOF has no cause and no continuation', () => {
  const { window, metadata } = read(numbered(5), { limit: 5 });
  assert.equal(window.eof, true);
  assert.equal(window.cause, undefined);
  assert.doesNotMatch(metadata, /Continue/);
  const over = read(numbered(5), { limit: 50 });
  assert.equal(over.window.end, 5);
  assert.equal(over.window.eof, true);
});

test('explicit paging: windows, tail windows and Continue values', () => {
  const file = numbered(10);
  const first = read(file, { offset: 1, limit: 4 });
  assert.equal(first.window.content, 'line 1\nline 2\nline 3\nline 4');
  assert.equal(first.metadata, 'Lines: 1-4 of 10\nStatus: partial window (line limit); more source follows\nContinue: offset=5, limit=4');
  const middle = read(file, { offset: 5, limit: 4 });
  assert.equal(middle.window.content, 'line 5\nline 6\nline 7\nline 8');
  assert.match(middle.metadata, /Continue: offset=9, limit=4$/);
  const tail = read(file, { offset: 9, limit: 4 });
  assert.equal(tail.window.content, 'line 9\nline 10\n');
  assert.equal(tail.metadata, 'Lines: 9-10 of 10\nStatus: tail window; EOF');
});

test('Continue carries allow_large and, without a limit, the remaining line count', () => {
  const options = readOptions({ allow_large: true, limit: 3 });
  const window = readWindow(numbered(10), options);
  assert.equal(readMetadata(window, options), 'Lines: 1-3 of 10\nStatus: partial window (line limit); more source follows\nContinue: offset=4, limit=3, allow_large=true');
  // Budget-cut with no limit: limit is the number of lines still to read.
  const long = Array.from({ length: 400 }, () => 'x'.repeat(1000)).join('\n') + '\n';
  const large = read(long, { allow_large: true });
  assert.equal(large.window.cause, 'output byte limit');
  assert.match(large.metadata, new RegExp(`Continue: offset=${large.window.end + 1}, limit=${400 - large.window.end}, allow_large=true$`));
});

test('Continue limit shrinks by the delivered lines after a byte-budget cut', () => {
  const long = Array.from({ length: 100 }, () => 'x'.repeat(1000)).join('\n') + '\n';
  const { window, metadata } = read(long, { limit: 100 });
  assert.equal(window.cause, 'output byte limit');
  assert.ok(window.end < 100);
  assert.match(metadata, new RegExp(`partial window \\(output byte limit\\).*\\nContinue: offset=${window.end + 1}, limit=${100 - window.end}$`, 's'));
});

test('byte budget is 32 KiB minus a 2 KiB reserve, measured on "n<TAB>line<LF>"', () => {
  // 10 lines costing exactly 3072 bytes each fill the 30720 usable bytes.
  const exact = (count: number) => Array.from({ length: count }, (_, index) => 'x'.repeat(index + 1 < 10 ? 3069 : 3068));
  const fits = [...exact(10), 'tail'];
  assert.equal(bytes(`10\t${fits[9]}\n`), 3072);
  const filled = read(fits.join('\n') + '\n');
  assert.equal(filled.window.end, 10);
  assert.equal(filled.window.cause, 'output byte limit');
  assert.equal(filled.window.eof, false);
  // One more byte in the tenth line and it no longer fits.
  const over = [...exact(9), 'x'.repeat(3069), 'tail'];
  const cut = read(over.join('\n') + '\n');
  assert.equal(cut.window.end, 9);
  assert.equal(cut.window.cause, 'output byte limit');
  assert.match(cut.metadata, /Continue: offset=10, limit=191$/);
  // The same 10-line file fits when it ends at line 10 (EOF, nothing cut).
  const whole = read(exact(10).join('\n') + '\n');
  assert.equal(whole.window.eof, true);
  assert.equal(whole.window.cause, undefined);
});

test('allow_large raises the budget to 256 KiB minus the same reserve', () => {
  // 100 lines of 2000 bytes each (about 200 KB) overflow 32 KiB but fit 256 KiB.
  const file = Array.from({ length: 100 }, () => 'x'.repeat(2000)).join('\n') + '\n';
  assert.equal(read(file, { limit: 100 }).window.cause, 'output byte limit');
  const large = read(file, { limit: 100, allow_large: true });
  assert.equal(large.window.end, 100);
  assert.equal(large.window.eof, true);
  assert.equal(large.window.cause, undefined);
  // Cut at whole lines under the large budget as well.
  const huge = Array.from({ length: 300 }, () => 'x'.repeat(2000)).join('\n') + '\n';
  const cut = read(huge, { allow_large: true });
  const expected = Math.floor((LARGE_READ_BYTES - 2048) / 2005); // 2000 + "100\t" + "\n" is about 2005 for 3-digit numbers
  assert.ok(cut.window.end >= expected - 2 && cut.window.end <= expected + 1, `${cut.window.end} vs ${expected}`);
  assert.equal(cut.window.cause, 'output byte limit');
});

test('bytes are UTF-8 bytes, not characters', () => {
  // 'é' is two bytes: 1000 of them cost 2000 bytes per line.
  const file = Array.from({ length: 30 }, () => 'é'.repeat(1000)).join('\n') + '\n';
  const { window } = read(file, { limit: 30 });
  const cost = (n: number) => bytes(`${n}\t${'é'.repeat(1000)}\n`);
  let used = 2048, fitting = 0;
  for (let n = 1; n <= 30 && used + cost(n) <= READ_BYTES; n++) { used += cost(n); fitting = n; }
  assert.equal(window.end, fitting);
  assert.ok(fitting < 30);
});

test('a first line over the budget is an error that suggests allow_large', () => {
  const big = `${'x'.repeat(31000)}\nsmall\n`;
  assert.throws(() => read(big), /Line 1 alone exceeds the 32 KiB Read limit\. Retry with allow_large=true\./);
  // Which line is named follows the offset.
  assert.throws(() => read(`ok\nok\n${'x'.repeat(31000)}\n`, { offset: 3 }), /Line 3 alone exceeds the 32 KiB/);
  // Works once allow_large is given.
  assert.equal(read(big, { allow_large: true }).window.end, 2);
});

test('even allow_large rejects a first line over 256 KiB', () => {
  const huge = 'x'.repeat(LARGE_READ_BYTES) + '\n';
  assert.throws(() => read(huge, { allow_large: true }), /Line 1 alone exceeds the 256 KiB Read limit; inspect it in an ADT client\./);
});

test('an oversized later line cuts the window instead of failing', () => {
  const file = `a\nb\n${'x'.repeat(40000)}\nc\n`;
  const { window, metadata } = read(file);
  assert.equal(window.end, 2);
  assert.equal(window.cause, 'output byte limit');
  assert.match(metadata, /Continue: offset=3, limit=198$/);
  assert.throws(() => read(file, { offset: 3 }), /Line 3 alone exceeds/);
});

test('offset beyond EOF yields an empty window', () => {
  const { window, metadata } = read('a\nb\nc\n', { offset: 4 });
  assert.deepEqual(window, { start: 4, end: 3, totalLines: 3, lines: [], content: '', eof: true });
  assert.equal(metadata, 'Lines: none (offset 4 is beyond EOF; the file has 3 lines)');
  assert.equal(read('a\nb\nc\n', { offset: 99 }).window.end, 98);
});

test('an empty file has no lines, whatever the offset', () => {
  for (const input of [{}, { offset: 3 }, { allow_large: true }]) {
    const { window, metadata } = read('', input);
    assert.equal(window.totalLines, 0);
    assert.deepEqual(window.lines, []);
    assert.equal(window.content, '');
    assert.equal(window.eof, true);
    assert.equal(metadata, 'Lines: empty file');
  }
});

test('a lone newline is one blank line, not an empty file', () => {
  const { window, metadata } = read('\n');
  assert.equal(window.totalLines, 1);
  assert.deepEqual(window.lines, ['']);
  assert.equal(window.content, '\n');
  assert.equal(metadata, 'Lines: 1-1 of 1\nStatus: complete file');
});

test('intermediate blank lines are lines', () => {
  const { window } = read('a\n\n\nb\n');
  assert.equal(window.totalLines, 4);
  assert.deepEqual(window.lines, ['a', '', '', 'b']);
  assert.equal(read('a\n\n\nb\n', { offset: 2, limit: 1 }).window.content, '', 'a blank line alone is an empty string');
  assert.equal(read('a\n\n\nb\n', { offset: 2, limit: 1 }).window.lines.length, 1);
});

test('the terminal newline is kept only when the window reaches EOF', () => {
  const file = 'a\nb\nc\n';
  assert.equal(read(file).window.content, 'a\nb\nc\n');
  assert.equal(read(file, { limit: 2 }).window.content, 'a\nb');
  assert.equal(read(file, { offset: 3 }).window.content, 'c\n');
  assert.equal(read(file, { offset: 3, limit: 1 }).window.content, 'c\n');
  // A file without a terminal newline never gains one.
  assert.equal(read('a\nb\nc').window.content, 'a\nb\nc');
  assert.equal(read('a\nb\nc', { offset: 3 }).window.content, 'c');
  // A trailing blank line stays a line before the final newline.
  assert.equal(read('a\n\n').window.content, 'a\n\n');
  assert.equal(read('a\n\n', { limit: 1 }).window.content, 'a');
  // A byte-cut window never ends with the newline, even if the source has one.
  const long = Array.from({ length: 100 }, () => 'x'.repeat(1000)).join('\n') + '\n';
  assert.ok(!read(long, { limit: 100 }).window.content.endsWith('\n'));
});

test('sourceLines: ADT omits the terminal newline from the line count', () => {
  assert.deepEqual(sourceLines(''), { lines: [], terminal: false });
  assert.deepEqual(sourceLines('\n'), { lines: [''], terminal: true });
  assert.deepEqual(sourceLines('a'), { lines: ['a'], terminal: false });
  assert.deepEqual(sourceLines('a\n'), { lines: ['a'], terminal: true });
  assert.deepEqual(sourceLines('a\nb'), { lines: ['a', 'b'], terminal: false });
  assert.deepEqual(sourceLines('a\n\n'), { lines: ['a', ''], terminal: true });
  assert.deepEqual(sourceLines('\n\n'), { lines: ['', ''], terminal: true });
});
