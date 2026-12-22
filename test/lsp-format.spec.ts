// Ported from abap-lsp test/references.test.mjs and test/protocol.test.mjs (formatLsp cases).
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLsp, formatSymbols, formatFiles, fileShorthand, symbolFilter, filterLabel } from '../src/core/lsp-format.ts';

// findReferences and goToDefinition: AFF file name shorthands grouped by package, positions in line order
{

const D = 'abap:/repotree-v1/TEST_000_USER_EN';
const lib = (path: string) => `${D}/System%20Library/${path}`;
const origin = lib('BASIS/SABP/Source%20Code%20Library/Classes/CL_ORIGIN/cl_origin.clas.abap');
const a = lib('Z%20PACKAGE/zcl_a.clas.abap');
const b = lib('BASIS/SCRP/Source%20Code%20Library/Function%20Groups/CHGU/chgu.fugr.ch_props.func.abap');
const local = `${D}/Local%20Objects%20%28%24TMP%29/SOMEONE/ZDEMO/Source%20Code%20Library/Programs/ZPROG/zprog.prog.abap`;
const ktd = `${D}/Local%20Objects%20%28%24TMP%29/SOMEONE/Texts/Knowledge%20Transfer%20Documents/ZKTD/zktd.sktdtyp.jsonc`;
const pos = (line: number, character: number) => ({ line, character });
const span = (sl: number, sc: number, el: number, ec: number) => ({ start: pos(sl, sc), end: pos(el, ec) });
const hit = (target: string, range?: unknown) => ({ uri: target, ...(range ? { range } : {}) });
const at = (target: string, line: number, character?: number) => hit(target, span(line, character ?? 0, line, (character ?? 0) + 3));
const LEGEND = 'Files are abap: shorthands for Read, Grep and LSP; positions are line:character, Read with offset=line.';
const refs = (value: unknown, operation: string = 'findReferences') => formatLsp(operation, origin, value);
// The rows after the summary and legend.
const body = (result: { result: string }) => result.result.split('\n').slice(2);
// The positions shown for one file label.
const positions = (result: { result: string }, label: string) => {
  const row = result.result.split('\n').find((line: string) => line.startsWith(`  ${label}  `));
  assert.ok(row, `no row for ${label}:\n${result.result}`);
  return row!.slice(label.length + 4);
};

test('references: summary, legend, packages with shorthand file rows, positions in line order', () => {
  const result = refs([at(local, 40, 2), at(a, 80, 4), at(b, 51, 38), at(origin, 2863, 9), at(origin, 231, 16), at(local, 9, 0), hit(ktd, span(0, 0, 0, 0))]);
  assert.deepEqual(result, {
    operation: 'findReferences', filePath: origin, resultCount: 7, fileCount: 5,
    result: [
      '7 references in 5 files, by package.', LEGEND,
      'BASIS/SABP', '  abap:cl_origin.clas.abap  232:17, 2864:10',
      'BASIS/SCRP', '  abap:chgu.fugr.ch_props.func.abap  52:39',
      'Z PACKAGE', '  abap:zcl_a.clas.abap  81:5',
      '$TMP/SOMEONE', '  abap:zktd.sktdtyp.jsonc  1:1 (point)',
      '$TMP/SOMEONE/ZDEMO', '  abap:zprog.prog.abap  10:1, 41:3',
    ].join('\n'),
  });
});

test('references: 46 hits in 18 files keep their counts, each file on one row', () => {
  const files = Array.from({ length: 18 }, (_, i) => lib(`PKG${String(i).padStart(2, '0')}/zcl_file_${i}.clas.abap`));
  const result = refs(Array.from({ length: 46 }, (_, i) => at(files[i % 18]!, 64 + i, 9)));
  assert.equal(result.resultCount, 46);
  assert.equal(result.fileCount, 18);
  assert.equal(result.result.split('\n')[0], '46 references in 18 files, by package.');
  assert.equal(body(result).length, 36);
  assert.doesNotMatch(result.result, /repotree-v1|Read:/);
  assert.equal(positions(result, 'abap:zcl_file_0.clas.abap'), '65:10, 83:10, 101:10');
});

test('references: duplicate hits stay, as ADT reported them', () => {
  const result = refs([at(a, 64, 9), at(a, 64, 9), at(a, 64, 15)]);
  assert.equal(result.result.split('\n')[0], '3 references in 1 file, by package.');
  assert.equal(positions(result, 'abap:zcl_a.clas.abap'), '65:10, 65:10, 65:16');
});

test('references: full URIs where a shorthand would be ambiguous or point to another destination', () => {
  const twin = lib('OTHER/zcl_a.clas.abap');
  const foreign = 'abap:/repotree-v1/OTHER_000_USER_EN/System%20Library/Z%20PACKAGE/zcl_x.clas.abap';
  const result = refs([at(a, 1), at(twin, 2), at(foreign, 3), at('file:///tmp/plain.abap', 4)]);
  for (const target of [a, twin, foreign, 'file:///tmp/plain.abap']) assert.equal(result.result.split(target).length - 1, 1, target);
  assert.doesNotMatch(result.result, /abap:zcl_a\.clas\.abap|abap:zcl_x/);
  assert.match(result.result, /^\(no package\)$/m);
  assert.equal(result.fileCount, 4);
});

for (const [label, range, shown] of [
  ['same-line span', span(8, 2, 8, 11), '9:3'],
  ['next-line column-zero end is one line', span(8, 7, 9, 0), '9:8'],
  ['column-zero exclusive end', span(419, 0, 447, 0), '420:1 (lines 420-447)'],
  ['nonzero end includes its line', span(419, 0, 447, 1), '420:1 (lines 420-448)'],
  ['zero-length span is a point', span(64, 9, 64, 9), '65:10 (point)'],
  ['start-only range is a point', { start: pos(70, 2) }, '71:3 (point)'],
]) {
  test(`reference position: ${label}`, () => assert.equal(positions(refs([hit(a, range)]), 'abap:zcl_a.clas.abap'), shown));
}

test('references: missing and malformed spans stay as rows, counted, without invented positions', () => {
  const invalid = [undefined, {}, { end: pos(2, 0) }, { start: pos(2, 0), end: {} }, { start: pos(2, 0), end: null }, span(4, 0, 2, 0), span(2, 5, 2, 1)];
  for (const bad of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) {
    const range = span(30, 0, 35, 0); range.end.line = bad; invalid.push(range);
  }
  const result = refs([...invalid.map(range => hit(a, range)), at(a, 10)]);
  assert.equal(result.resultCount, invalid.length + 1);
  assert.equal(positions(result, 'abap:zcl_a.clas.abap'), ['11:1', ...invalid.map(() => 'position unavailable')].join(', '));
  assert.doesNotMatch(result.result, /NaN|Infinity/);
});

test('references: the largest incrementable coordinates stay exact', () => {
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(positions(refs([hit(a, span(max - 2, max - 2, max - 1, max - 1))]), 'abap:zcl_a.clas.abap'), `${max - 1}:${max - 1} (lines ${max - 1}-${max})`);
});

test('references: UTF-16 cursor units are kept', () => {
  assert.equal('é😀'.length, 3);
  assert.equal(positions(refs([hit(a, span(10, 3, 10, 12))]), 'abap:zcl_a.clas.abap'), '11:4');
});

test('LocationLinks use the target selection for the cursor, the target range for lines, never the origin', () => {
  const result = refs([
    { targetUri: a, targetRange: span(419, 0, 447, 0), targetSelectionRange: span(420, 9, 420, 12), originSelectionRange: span(0, 0, 200, 0) },
    { targetUri: a, targetRange: span(10, 0, 5, 0), targetSelectionRange: span(12, 3, 12, 8) },
    { targetUri: a, targetRange: span(20, 0, 24, 0), targetSelectionRange: span(-1, 0, 1, 0) },
    { targetUri: a, originSelectionRange: span(0, 0, 100, 0) },
  ]);
  assert.equal(positions(result, 'abap:zcl_a.clas.abap'), '13:4, 21:1 (lines 21-24), 421:10 (lines 420-447), position unavailable');
});

test('references: empty results read as native\'s; a hit without a URI throws', () => {
  for (const value of [null, undefined, []]) {
    assert.deepEqual(refs(value), { operation: 'findReferences', filePath: origin, result: 'No references found. This may occur if the symbol has no usages, or if ADT\'s where-used index does not cover them.', resultCount: 0, fileCount: 0 });
  }
  for (const invalid of [{ range: span(0, 0, 0, 1) }, { targetRange: span(0, 0, 0, 1) }]) {
    assert.throws(() => refs([at(a, 1), invalid]), /URI/i);
  }
});

test('a single reference object formats like a list of one', () => {
  const result = refs(at(a, 64, 9));
  assert.equal(result.result.split('\n')[0], '1 reference in 1 file, by package.');
  assert.equal(positions(result, 'abap:zcl_a.clas.abap'), '65:10');
});

test('one definition reads as native\'s Defined in; several use the reference layout', () => {
  const one = refs({ targetUri: a, targetRange: span(419, 0, 447, 0), targetSelectionRange: span(419, 9, 419, 12) }, 'goToDefinition');
  assert.deepEqual(one.result.split('\n'), ['Defined in abap:zcl_a.clas.abap:420:10', 'Package: Z PACKAGE; the definition spans lines 420-447']);
  assert.deepEqual(refs(at(a, 64, 9), 'goToDefinition').result.split('\n'), ['Defined in abap:zcl_a.clas.abap:65:10', 'Package: Z PACKAGE']);
  const many = refs([at(b, 10), at(a, 20), at(a, 30)], 'goToDefinition');
  assert.equal(many.result.split('\n')[0], '3 definitions in 2 files, by package.');
  assert.equal(positions(many, 'abap:zcl_a.clas.abap'), '21:1, 31:1');
  assert.equal(positions(refs({ uri: a }, 'goToDefinition'), 'abap:zcl_a.clas.abap'), 'position unavailable');
});
}

// Other operations (ported from protocol.test.mjs)
{

const destination = 'TEST_000_USER_EN';
const uri = `abap:/repotree-v1/${destination}/System%20Library/zcl_protocol.clas.abap`;
const targetUri = uri.replace('zcl_protocol', 'zcl_target');
const position = (line: number, character: number) => ({ line, character });
const range = (sl: number, sc: number, el: number, ec: number) => ({ start: position(sl, sc), end: position(el, ec) });
const method = (extra: unknown = {}) => ({ name: 'RUN', kind: 6, ...(extra as Record<string, unknown>) });

function output(operation: string, value: unknown) {
  const result = formatLsp(operation, uri, value);
  assert.deepEqual(Object.keys(result).sort(), ['operation', 'filePath', 'result', 'resultCount', 'fileCount'].sort());
  assert.equal(result.operation, operation);
  assert.equal(result.filePath, uri);
  assert.equal(typeof result.result, 'string');
  assert.ok(Number.isSafeInteger(result.resultCount));
  assert.ok(Number.isSafeInteger(result.fileCount));
  if (operation !== 'hover') compactOutput(result.result);
  return result;
}

function hints(text: string) {
  return [...text.matchAll(/Read:\s*offset=(\d+),\s*limit=(\d+)/g)]
    .map(([, offset, limit]) => ({ offset: Number(offset!), limit: Number(limit!) }));
}

function compactOutput(text: string) {
  assert.doesNotMatch(text, /(?:Source|Selection|Location) range:|end-exclusive/);
  assert.doesNotMatch(text, /\d+:\d+\s*[-–]\s*\d+:\d+/);
  let entryHints = 0;
  for (const line of text.split('\n')) {
    if (line.includes(' — ') || line.trim().startsWith('abap:/')) entryHints = 0;
    entryHints += (line.match(/Read:/g) ?? []).length;
    assert.ok(entryHints <= 1, `Duplicate Read hints in one entry: ${text}`);
  }
}

function sourceLines(text: string, offset: number, limit: number) {
  const read = text.split('\n').find(line => new RegExp(`Read:\\s*offset=${offset},\\s*limit=${limit}\\b`).test(line));
  assert.ok(read, text);
  if (/point[- ]only/i.test(read!)) {
    assert.equal(limit, 1, 'a point must not invent a multiline extent');
    assert.match(read!, new RegExp(`lines?\\s+${offset}(?:\\s*[-–]\\s*${offset})?\\b`, 'i'));
  } else {
    const label = /(?:selection|location)[- ]only/i.test(read!) ? '(?:source )?lines' : 'source lines';
    assert.match(read!, new RegExp(`${label}\\s+${offset}\\s*[-–]\\s*${offset + (limit - 1)}\\b`, 'i'));
  }
}

function limitedScope(text: string, scope: string = 'selection') {
  // The warning belongs to the usable hint, not a separate raw-LSP dump.
  const reads = text.split('\n').filter(line => line.includes('Read:'));
  assert.ok(reads.length, text);
  for (const read of reads) {
    assert.match(read, new RegExp(`${scope}[- ]only`, 'i'));
    assert.match(read, /source\s+(?:extent|range|span)[^\n]*(?:unavailable|missing|not supplied|not available)/i);
  }
}

test('nested DocumentSymbols keep selection cursors and hierarchy while reading full source windows', () => {
  const result = output('documentSymbol', [{
    name: 'ZCL_PROTOCOL', kind: 5, range: range(0, 0, 500, 0), selectionRange: range(0, 6, 0, 18),
    children: [method({ range: range(419, 0, 447, 0), selectionRange: range(419, 9, 419, 12), children: [
      { name: 'LOCAL', kind: 13, range: range(420, 2, 420, 20), selectionRange: range(420, 7, 420, 12) },
    ] })],
  }]);
  assert.equal(result.resultCount, 3);
  assert.equal(result.fileCount, 1);
  assert.equal(result.result.split('\n')[0], '3 symbols.');
  const headings = result.result.split('\n').filter(line => line.includes(' — '));
  assert.equal(headings.length, 3);
  assert.ok(headings[0]?.includes(`ZCL_PROTOCOL — ${uri}:1:7`));
  assert.ok(headings[1]?.includes(`RUN — ${uri}:420:10`));
  assert.ok(headings[2]?.includes(`LOCAL — ${uri}:421:8`));
  const indent = (line: string) => (line.match(/^\s*/) ?? [])[0]?.length ?? 0;
  assert.ok(indent(headings[1] ?? '') > indent(headings[0] ?? ''));
  assert.ok(indent(headings[2] ?? '') > indent(headings[1] ?? ''));
  sourceLines(result.result, 420, 28);
  sourceLines(result.result, 1, 500);
  sourceLines(result.result, 421, 1);
  assert.deepEqual(hints(result.result), [{ offset: 1, limit: 500 }, { offset: 420, limit: 28 }, { offset: 421, limit: 1 }]);
});

test('flat SymbolInformation uses location URI/range and counts distinct source files', () => {
  const result = output('documentSymbol', [
    { name: 'FIRST', kind: 6, location: { uri: targetUri, range: range(8, 4, 8, 9) } },
    { name: 'SECOND', kind: 6, location: { uri, range: range(30, 0, 33, 0) } },
    { name: 'THIRD', kind: 6, location: { uri: targetUri, range: range(40, 0, 40, 5) } },
  ]);
  assert.equal(result.resultCount, 3);
  assert.equal(result.fileCount, 2);
  assert.equal(result.result.split('\n')[0], '3 symbols.');
  assert.ok(result.result.includes(`FIRST — ${targetUri}:9:5`));
  sourceLines(result.result, 9, 1);
  sourceLines(result.result, 31, 3);
  sourceLines(result.result, 41, 1);
  assert.doesNotMatch(result.result, /method body/i);
  limitedScope(result.result, 'location');
  assert.deepEqual(hints(result.result), [{ offset: 9, limit: 1 }, { offset: 31, limit: 3 }, { offset: 41, limit: 1 }]);
});

test('selection-only DocumentSymbol warns rather than inventing a method body', () => {
  const result = output('documentSymbol', [method({ selectionRange: range(4, 3, 4, 6) })]);
  assert.ok(result.result.includes(`RUN — ${uri}:5:4`));
  sourceLines(result.result, 5, 1);
  limitedScope(result.result);
  assert.doesNotMatch(result.result, /method body/i);
  assert.deepEqual(hints(result.result), [{ offset: 5, limit: 1 }]);
});

test('equal full/selection ranges preserve the supplied class span without inferring missing extent', () => {
  const supplied = range(10, 0, 80, 0);
  const result = output('documentSymbol', [{ name: 'PUBLIC SECTION', kind: 5, range: supplied, selectionRange: supplied }]);
  assert.ok(result.result.includes(`PUBLIC SECTION — ${uri}:11:1`));
  sourceLines(result.result, 11, 70);
  assert.deepEqual(hints(result.result), [{ offset: 11, limit: 70 }]);
  const [summary, ...detail] = result.result.split('\n').filter(line => line.trim());
  assert.equal(summary, '1 symbol.');
  assert.equal(detail.length, 2, 'equal spans need only a heading and one source Read, not duplicate range dumps');
  assert.doesNotMatch(result.result, /method body|selection[- ]only|location[- ]only|unavailable|missing/i);
});

const lineWindows: Array<[string, ReturnType<typeof range>, number, number]> = [
  ['column-zero exclusive end', range(419, 0, 447, 0), 420, 28],
  ['nonzero end includes its line', range(419, 0, 447, 1), 420, 29],
  ['same-line span', range(8, 2, 8, 11), 9, 1],
  ['zero-length at column zero', range(8, 0, 8, 0), 9, 1],
  ['explicit origin point is not a missing range', range(0, 0, 0, 0), 1, 1],
  ['zero-length at nonzero column', range(8, 7, 8, 7), 9, 1],
  ['next-line column-zero end', range(8, 7, 9, 0), 9, 1],
];
for (const [label, span, offset, limit] of lineWindows) {
  test(`Read conversion: ${label}`, () => {
    const result = output('documentSymbol', [method({ range: span, selectionRange: span })]);
    assert.ok(result.result.includes(`RUN — ${uri}:${span.start.line + 1}:${span.start.character + 1}`));
    sourceLines(result.result, offset as number, limit as number);
    assert.deepEqual(hints(result.result), [{ offset: offset as number, limit: limit as number }]);
    if (span.start.line === span.end.line && span.start.character === span.end.character) {
      assert.match(result.result.split('\n').find((line: string) => line.includes('Read:')) ?? '', /point[- ]only/i);
    }
  });
}

test('UTF-16 coordinates are preserved for conceptual accented/astral source positions', () => {
  // é occupies one UTF-16 unit, 😀 two. The selection starts after both,
  // at character 3, not Unicode scalar index 2 or UTF-8 byte index 6.
  const prefix = 'é😀';
  assert.equal(prefix.length, 3);
  const result = output('documentSymbol', [{ name: 'méthode😀', kind: 6,
    range: range(10, 0, 11, 0), selectionRange: range(10, prefix.length, 10, prefix.length + 9) }]);
  assert.ok(result.result.includes(`méthode😀 — ${uri}:11:4`));
  sourceLines(result.result, 11, 1);
  assert.deepEqual(hints(result.result), [{ offset: 11, limit: 1 }]);
});

test('missing positions retain names/URIs and unavailable notices, not fabricated defaults', () => {
  for (const [operation, value, retained] of [
    ['documentSymbol', [method()], 'RUN'] as const,
    ['documentSymbol', [{ name: 'FLAT', location: { uri: targetUri } }], 'FLAT'] as const,
  ]) {
    const result = output(operation, value);
    assert.ok(result.result.includes(retained));
    assert.ok(result.result.includes(operation === 'documentSymbol' && retained === 'RUN' ? uri : targetUri));
    assert.match(result.result, /unavailable|not available|not supplied|missing/i);
    assert.doesNotMatch(result.result, /:1:1\b|Read:\s*offset=/);
    assert.equal(result.resultCount, 1);
    assert.equal(result.fileCount, 1);
  }
});

const invalidCoordinates = [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1];
for (const bad of invalidCoordinates) {
  for (const endpoint of ['start', 'end']) {
    for (const coordinate of ['line', 'character']) {
      test(`rejects ${String(bad)} ${endpoint}.${coordinate} and falls back independently`, () => {
        const invalid = range(30, 0, 35, 0);
        (invalid[endpoint as keyof typeof invalid] as any)[coordinate] = bad;
        const fallback = range(31, 4, 31, 7);
        const result = output('documentSymbol', [method({ range: invalid, selectionRange: fallback })]);
        limitedScope(result.result);
        assert.ok(result.result.includes(`RUN — ${uri}:32:5`));
        sourceLines(result.result, 32, 1);
        assert.deepEqual(hints(result.result), [{ offset: 32, limit: 1 }]);
        assert.doesNotMatch(result.result, /NaN|Infinity|offset=-|limit=-/);
        const validFull = output('documentSymbol', [method({ range: range(30, 0, 35, 0), selectionRange: invalid })]);
        assert.ok(validFull.result.includes(`RUN — ${uri}:31:1`));
        sourceLines(validFull.result, 31, 5);
        assert.deepEqual(hints(validFull.result), [{ offset: 31, limit: 5 }]);
      });
    }
  }
}

test('summary line: documentSymbol counts nested symbols, singular for one', () => {
  const first = (value: unknown) => formatLsp('documentSymbol', uri, value).result.split('\n')[0];
  assert.equal(first([method({ range: range(1, 0, 2, 0), selectionRange: range(1, 0, 1, 3) })]), '1 symbol.');
  assert.equal(first([{ name: 'A', kind: 5, range: range(0, 0, 9, 0), selectionRange: range(0, 0, 0, 1),
    children: [method({ range: range(1, 0, 2, 0), selectionRange: range(1, 0, 1, 3) })] }]), '2 symbols.');
});

test('hover and empty outcomes carry no summary line', () => {
  assert.equal(output('hover', { contents: 'plain hover' }).result, 'plain hover');
  for (const operation of ['documentSymbol', 'goToDefinition', 'findReferences']) {
    assert.doesNotMatch(output(operation, []).result, /\d+ (?:symbols?|references?|definitions?)/);
  }
  assert.doesNotMatch(formatSymbols('abap:/x', []).result, /\d+ symbols?/);
});

test('hover starts with native\'s header when the position is known; empty outcomes read as native\'s', () => {
  assert.equal(formatLsp('hover', uri, { contents: '**ABAP**' }, { line: 8, character: 4 }).result, 'Hover info at 9:5:\n\n**ABAP**');
  for (const contents of ['plain hover', { kind: 'markdown', value: '**ABAP**' }, ['one', { language: 'abap', value: 'two' }]]) {
    const expected = typeof contents === 'string' ? contents : Array.isArray(contents) ? 'one\n\ntwo' : '**ABAP**';
    assert.deepEqual(output('hover', { contents }), { operation: 'hover', filePath: uri, result: expected, resultCount: 1, fileCount: 1 });
  }
  for (const value of [null, undefined]) {
    assert.deepEqual(output('hover', value), { operation: 'hover', filePath: uri, result: 'No hover information available. This may occur if the cursor is not on a symbol, or if ADT cannot resolve it (a syntax error before it, or a name only known at runtime).', resultCount: 0, fileCount: 0 });
  }
  for (const operation of ['documentSymbol', 'goToDefinition', 'findReferences']) {
    for (const value of [null, []]) {
      const result = output(operation, value);
      assert.equal(result.result, operation === 'documentSymbol' ? 'No symbols found in document. This may occur if the file is empty, or if ADT has no outline for it.' : operation === 'goToDefinition' ? 'No definition found. This may occur if the cursor is not on a symbol, or if ADT cannot resolve it (a syntax error before it, or a name only known at runtime).' : 'No references found. This may occur if the symbol has no usages, or if ADT\'s where-used index does not cover them.');
      assert.equal(result.resultCount, 0);
      assert.equal(result.fileCount, 0);
    }
  }
});
}

// formatSymbols: adt-dev's flat one-based symbol list, as a compact outline
{
  const file = 'abap:/repotree-v1/D/src/zcl_a.clas.abap';
  const legend = 'Ranges are start-end (lines); Read a body with offset=start, limit=lines. Groups by kind and visibility, names A-Z.';

  test('formatSymbols groups by kind and visibility in a fixed order, names A-Z, URI once', () => {
    const result = formatSymbols(file, [
      { name: 'ZETA', kind: 'method', visibility: 'private', startLine: 40, endLine: 44, section: 'implementation' },
      { name: 'ZCL_A', kind: 'class', visibility: 'public', startLine: 30, endLine: 50, section: 'implementation' },
      { name: 'C_MAX', kind: 'constant', visibility: 'public', startLine: 4, endLine: 4 },
      { name: 'ALPHA', kind: 'method', visibility: 'private', startLine: 32, endLine: 38, section: 'implementation' },
      { name: 'RUN', kind: 'method', visibility: 'public', startLine: 46, endLine: 49 },
      { name: 'C_MIN', kind: 'constant', visibility: 'public', startLine: 3, endLine: 3 },
      { name: 'ZCL_A', kind: 'class', visibility: 'public', startLine: 1, endLine: 28, section: 'definition' },
      { name: 'MV_STATE', kind: 'attribute', visibility: 'protected', startLine: 8, endLine: 8 },
      { name: 'CONSTRUCTOR', kind: 'constructor', visibility: 'public', startLine: 31, endLine: 31 },
      { name: 'DEBUG', kind: 'macro' },
    ]);
    assert.deepEqual(result, {
      operation: 'documentSymbol', filePath: file, resultCount: 10, fileCount: 1,
      result: [
        `10 symbols in ${file}.`, legend,
        '', 'Classes, public (2)', '  ZCL_A definition 1-28 (28)', '  ZCL_A implementation 30-50 (21)',
        '', 'Constructors, public (1)', '  CONSTRUCTOR 31-31 (1)',
        '', 'Methods, public (1)', '  RUN 46-49 (4)',
        '', 'Methods, private (2)', '  ALPHA implementation 32-38 (7)', '  ZETA implementation 40-44 (5)',
        '', 'Constants, public (2), lines 3-4:', '  C_MAX, C_MIN',
        '', 'Attributes, protected (1), lines 8-8:', '  MV_STATE',
        '', 'Macros (1), no line range from ADT; Grep for the name:', '  DEBUG',
      ].join('\n'),
    });
    assert.equal(result.result.split(file).length, 2, 'the URI appears once');
  });

  test('formatSymbols ranks the largest bodies only when there are more than five', () => {
    const methods = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `M${i}`, kind: 'method', startLine: 10 * i + 1, endLine: 10 * i + 1 + i }));
    assert.doesNotMatch(formatSymbols(file, methods(5)).result, /^Largest:/m);
    const six = formatSymbols(file, [...methods(6), { name: 'BIG_TYPE', kind: 'type', startLine: 100, endLine: 400 }]).result;
    assert.match(six, /^Largest: M5 6, M4 5, M3 4, M2 3, M1 2$/m);
  });

  test('formatSymbols lists symbols without a usable range instead of dropping them', () => {
    const result = formatSymbols(file, [
      { name: 'ZERO', kind: 'method', startLine: 0, endLine: 3 },
      { name: 'REVERSED', kind: 'method', startLine: 5, endLine: 4 },
      { name: 'FRACTION', kind: 'method', startLine: 1.5, endLine: 3 },
      { name: 'OK', kind: 'method', startLine: 3, endLine: 3 },
      { name: 'ODD', kind: 'enhancement', startLine: 9, endLine: 9 },
    ]);
    assert.equal(result.resultCount, 5);
    assert.equal(result.result.split('\n').slice(2).join('\n'), [
      '', 'Methods (1)', '  OK 3-3 (1)',
      '', 'enhancement symbols (1)', '  ODD 9-9 (1)',
      '', 'Methods (3), no line range from ADT; Grep for the name:', '  FRACTION, REVERSED, ZERO',
    ].join('\n'));
  });

  test('formatSymbols reports an empty outcome for no named symbols', () => {
    for (const symbols of [[], [{ name: '', kind: 'method', startLine: 1, endLine: 2 }], [{ kind: 'method' } as any]]) {
      assert.deepEqual(formatSymbols(file, symbols), {
        operation: 'documentSymbol', filePath: file, result: 'No symbols found in document. This may occur if the file is empty, or if ADT has no outline for it.', resultCount: 0, fileCount: 0,
      });
    }
  });

  // M1.2: formatSymbols keeps owner class for each symbol, groups by owner when multiple classes present
  test('formatSymbols groups symbols by owner class when multiple classes are present', () => {
    // Fixture from plan appendix: cl_aff_language_converter.clas.implementations.abap with two local classes
    const result = formatSymbols(file, [
      { name: 'LCL_SAP1_BCP47_CACHE', kind: 'class', visibility: 'private', startLine: 5, endLine: 28, section: 'definition' },
      { name: 'LCL_SAP1_BCP47_CACHE', kind: 'class', visibility: 'private', startLine: 30, endLine: 46, section: 'implementation' },
      { name: 'CREATE_INSTANCE', kind: 'method', visibility: 'public', startLine: 32, endLine: 34 },
      { name: 'GET', kind: 'method', visibility: 'public', startLine: 36, endLine: 40 },
      { name: 'ADD', kind: 'method', visibility: 'public', startLine: 42, endLine: 44 },
      { name: 'TY_SAP1_BCP47_MAP_ENTRY', kind: 'type', visibility: 'private', startLine: 22, endLine: 25 },
      { name: 'SAP1_BCP47_MAP', kind: 'attribute', visibility: 'private', startLine: 27, endLine: 27 },
      { name: 'LCL_BCP47_SAP1_CACHE', kind: 'class', visibility: 'private', startLine: 49, endLine: 70, section: 'definition' },
      { name: 'LCL_BCP47_SAP1_CACHE', kind: 'class', visibility: 'private', startLine: 72, endLine: 88, section: 'implementation' },
      { name: 'CREATE_INSTANCE', kind: 'method', visibility: 'public', startLine: 74, endLine: 76 },
      { name: 'GET_SAP1_LANGUAGE', kind: 'method', visibility: 'public', startLine: 78, endLine: 82 },
      { name: 'ADD_BCP47_LANGUAGE_TO_CACHE', kind: 'method', visibility: 'public', startLine: 84, endLine: 86 },
      { name: 'TY_BCP47_SAP1_MAP_ENTRY', kind: 'type', visibility: 'private', startLine: 64, endLine: 67 },
      { name: 'BCP47_SAP1_MAP', kind: 'attribute', visibility: 'private', startLine: 69, endLine: 69 },
    ]);
    // Each CREATE_INSTANCE must appear with correct line numbers under its own class
    assert.ok(result.result.includes('CREATE_INSTANCE 32-34'), 'First CREATE_INSTANCE with lines 32-34');
    assert.ok(result.result.includes('CREATE_INSTANCE 74-76'), 'Second CREATE_INSTANCE with lines 74-76');
    // Both class names should appear with owner headings (not as "Classes" groups)
    assert.ok(result.result.includes('LCL_SAP1_BCP47_CACHE (class, private)'), 'First class as owner heading');
    assert.ok(result.result.includes('LCL_BCP47_SAP1_CACHE (class, private)'), 'Second class as owner heading');
    // Verify no line span crosses from one class to another (no unowned symbols)
    assert.ok(result.result.includes('(file level)') === false, 'No unowned (file level) symbols');
  });

  test('formatSymbols handles interleaved class definitions and implementations with file-level symbols', () => {
    // Test shape: def A, def B, impl B, impl A, plus a symbol outside all classes
    const result = formatSymbols(file, [
      { name: 'CLASS_A', kind: 'class', visibility: 'public', startLine: 1, endLine: 10, section: 'definition' },
      { name: 'CLASS_B', kind: 'class', visibility: 'public', startLine: 15, endLine: 20, section: 'definition' },
      { name: 'B_METHOD', kind: 'method', visibility: 'public', startLine: 17, endLine: 19 },
      { name: 'CLASS_B', kind: 'class', visibility: 'public', startLine: 25, endLine: 40, section: 'implementation' },
      { name: 'CLASS_A', kind: 'class', visibility: 'public', startLine: 50, endLine: 80, section: 'implementation' },
      { name: 'A_METHOD', kind: 'method', visibility: 'public', startLine: 55, endLine: 65 },
      { name: 'GLOBAL_CONST', kind: 'constant', visibility: 'public', startLine: 90, endLine: 90 },
    ]);
    // CLASS_A should be grouped before CLASS_B (by first startLine)
    assert.ok(result.result.indexOf('CLASS_A (class, public)') < result.result.indexOf('CLASS_B (class, public)'), 'Classes ordered by first occurrence');
    // Both classes should have their definitions and implementations listed
    assert.ok(result.result.includes('definition 1-10'), 'CLASS_A definition');
    assert.ok(result.result.includes('implementation 50-80'), 'CLASS_A implementation');
    assert.ok(result.result.includes('definition 15-20'), 'CLASS_B definition');
    assert.ok(result.result.includes('implementation 25-40'), 'CLASS_B implementation');
    // Global const should be under (file level)
    assert.ok(result.result.includes('(file level)'), 'File-level section exists');
    assert.ok(result.result.includes('GLOBAL_CONST'), 'Global symbol under file level');
  });
}

test('references from a flat URI (standalone adt-dev) group under (no package) with file shorthands', () => {
  const origin = 'abap:/flat/D/seuj.fugr.rs_testdata_get.func.abap';
  const include = 'abap:/repotree-v1/D/System%20Library/SEUJ/Source%20Code%20Library/Function%20Groups/SEUJ/seuj.fugr.lseuji01.reps.abap';
  const result = formatLsp('findReferences', origin, [
    { uri: origin, range: { start: { line: 0, character: 9 }, end: { line: 0, character: 24 } } },
    { uri: include, range: { start: { line: 4, character: 1 }, end: { line: 4, character: 5 } } },
  ]);
  assert.match(result.result, /\(no package\)\n {2}abap:seuj\.fugr\.rs_testdata_get\.func\.abap {2}1:10\nSEUJ\n {2}abap:seuj\.fugr\.lseuji01\.reps\.abap {2}5:2/);
});

// A class's files as one outline: a section per file with symbols, Read offsets per file.
{
  const main = 'abap:/repotree-v1/A4H/System%20Library/SAFF_CORE/Source%20Code%20Library/Classes/CL_AFF_FILE_NAME_MAPPER/cl_aff_file_name_mapper.clas.abap';
  const tests = main.replace('.clas.abap', '.clas.testclasses.abap');
  const mainSymbols = [{ name: 'CL_AFF_FILE_NAME_MAPPER', kind: 'class', visibility: 'public', startLine: 5, endLine: 85, section: 'definition' }, { name: 'FOR_ABAP', kind: 'method', visibility: 'public', startLine: 89, endLine: 93 }];
  const testSymbols = [
    { name: 'LTCL_FILE_MAPPER', kind: 'testclass', startLine: 2, endLine: 24, isFinal: true, section: 'definition' },
    { name: 'LTCL_FILE_MAPPER', kind: 'testclass', startLine: 27, endLine: 141, isFinal: true, section: 'implementation' },
    { name: 'SETUP', kind: 'method', visibility: 'private', startLine: 29, endLine: 33 },
    { name: 'GET_OBJECT_FROM_FILE', kind: 'testmethod', visibility: 'private', startLine: 89, endLine: 119 },
  ];

  test('formatFiles gives a section per file with symbols, headed by its shorthand', () => {
    const result = formatFiles(main, [{ uri: main, symbols: mainSymbols }, { uri: tests, symbols: testSymbols }, { uri: main.replace('.clas.abap', '.clas.macros.abap'), symbols: [] }]);
    assert.equal(result.resultCount, 6);
    assert.equal(result.fileCount, 2);
    assert.equal(result.filePath, main);
    const text = result.result;
    assert.ok(text.startsWith('6 symbols in 2 files of abap:cl_aff_file_name_mapper.clas.abap;'), text);
    assert.ok(text.includes('\nabap:cl_aff_file_name_mapper.clas.abap: 2 symbols\n'), text);
    assert.ok(text.includes('\nabap:cl_aff_file_name_mapper.clas.testclasses.abap: 4 symbols\n'), text);
    assert.ok(text.includes('Test methods, private (1)\n  GET_OBJECT_FROM_FILE 89-119 (31)'), text);
    assert.ok(!text.includes('macros'), 'an empty include gets no section');
    assert.ok(text.indexOf('clas.abap: 2') < text.indexOf('testclasses.abap: 4'), 'files in the given order');
  });

  test('formatFiles with symbols in one file only is that file\'s outline, reported for the asked URI', () => {
    const result = formatFiles(main, [{ uri: main, symbols: mainSymbols }, { uri: tests, symbols: [] }]);
    assert.equal(result.result, formatSymbols(main, mainSymbols).result);
    assert.equal(formatFiles(main, [{ uri: tests, symbols: testSymbols }]).filePath, main);
    assert.equal(formatFiles(main, [{ uri: main, symbols: [] }]).resultCount, 0);
  });

  test('a test class owner is headed as a test class, without a visibility ADT does not give', () => {
    const two = [...testSymbols, { name: 'LTCL_OTHER', kind: 'testclass', startLine: 150, endLine: 160, section: 'definition' }];
    assert.ok(formatSymbols(tests, two).result.includes('LTCL_FILE_MAPPER (test class): definition 2-24 (23), implementation 27-141 (115)'));
  });

  test('fileShorthand names a file by its decoded AFF name', () => {
    assert.equal(fileShorthand(tests), 'abap:cl_aff_file_name_mapper.clas.testclasses.abap');
    assert.equal(fileShorthand('abap:/repotree-v1/A4H/%24TMP/Classes/ZCL_A/zcl_a.clas.abap'), 'abap:zcl_a.clas.abap');
  });
}

test('symbolFilter: leading kind: terms become kinds, the rest a name regex', () => {
  assert.equal(symbolFilter(undefined), undefined);
  assert.equal(symbolFilter('  '), undefined);
  assert.deepEqual(symbolFilter('kind:testmethod'), { kinds: ['testmethod'] });
  assert.deepEqual(symbolFilter('^get_'), { namePattern: '^get_' });
  assert.deepEqual(symbolFilter('KIND:Method,constructor kind:method ^set_'), { kinds: ['method', 'constructor'], namePattern: '^set_' });
  assert.throws(() => symbolFilter('kind:methods'), /Unknown symbol kind "methods" in query; kinds: class, testclass/);
  assert.throws(() => symbolFilter('get_('), /not a valid regular expression/);
  assert.throws(() => symbolFilter(5), /query must be a string/);
  assert.equal(filterLabel({ kinds: ['testmethod'], namePattern: '^get_' }), 'kinds testmethod and names matching /^get_/i');
});
