import test from 'node:test';
import assert from 'node:assert/strict';
import { lsSymbols, adtDevOutlines } from '../src/core/ls-symbols.ts';
import { formatSymbols } from '../src/core/lsp-format.ts';

const pos = (line: number, character: number) => ({ line, character });
const sym = (name: string, kind: number, from: [number, number], to: [number, number], children?: unknown[]) =>
  ({ name, kind, range: { start: pos(...from), end: pos(...to) }, selectionRange: { start: pos(...from), end: pos(...to) }, ...(children ? { children } : {}) });

// The ADT LS's answer for this program on a test system (ADT 1.2.1, 2026-12-21), with a test class added.
const program = [
  'report zdemo.',                                  // 1
  'class lcl_a definition.',                        // 2
  '  public section.',                              // 3
  '    methods run.',                               // 4
  '  private section.',                             // 5
  '    data count type i.',                         // 6
  'endclass.',                                      // 7
  'class lcl_a implementation.',                    // 8
  '  method run.',                                  // 9
  '    data local type i.',                         // 10
  '  endmethod.',                                   // 11
  'endclass.',                                      // 12
  'form f_one.',                                    // 13
  "  write 'x'.",                                   // 14
  'endform.',                                       // 15
  'start-of-selection.',                            // 16
  '  perform f_one.',                               // 17
  'class ltc_a definition for testing',             // 18
  '  duration short risk level harmless.',          // 19
  '  private section.',                             // 20
  '    methods check for testing.',                 // 21
  'endclass.',                                      // 22
  'class ltc_a implementation.',                    // 23
  '  method check.',                                // 24
  '  endmethod.',                                   // 25
  'endclass.',                                      // 26
].join('\n');
const answer = [
  sym('LCL_A', 5, [1, 0], [6, 8], [sym('COUNT', 8, [5, 4], [5, 21])]),
  sym('LCL_A', 5, [7, 0], [11, 8], [sym('RUN', 6, [8, 2], [10, 12], [sym('LOCAL', 13, [9, 4], [9, 21])])]),
  sym('F_ONE', 12, [12, 0], [14, 8]),
  sym('START-OF-SELECTION', 19, [15, 0], [15, 18]),
  sym('LTC_A', 5, [17, 0], [21, 8]),
  sym('LTC_A', 5, [22, 0], [25, 8], [sym('CHECK', 6, [23, 2], [24, 12])]),
];

test('lsSymbols: kinds, sections and visibility from the statements, one-based lines, body locals left out', () => {
  assert.deepEqual(lsSymbols(answer, program), [
    { name: 'LCL_A', startLine: 2, endLine: 7, kind: 'class', section: 'definition' },
    { name: 'COUNT', startLine: 6, endLine: 6, kind: 'attribute', visibility: 'private' },
    { name: 'LCL_A', startLine: 8, endLine: 12, kind: 'class', section: 'implementation' },
    { name: 'RUN', startLine: 9, endLine: 11, kind: 'method', visibility: 'public' },
    { name: 'F_ONE', startLine: 13, endLine: 15, kind: 'form' },
    { name: 'START-OF-SELECTION', startLine: 16, endLine: 16, kind: 'eventblock' },
    { name: 'LTC_A', startLine: 18, endLine: 22, kind: 'testclass', section: 'definition' },
    { name: 'LTC_A', startLine: 23, endLine: 26, kind: 'testclass', section: 'implementation' },
    { name: 'CHECK', startLine: 24, endLine: 25, kind: 'testmethod', visibility: 'private' },
  ]);
});

test('lsSymbols: a function module is a function; filters apply locally', () => {
  const fm = 'function z_fm.\n  data x type i.\nendfunction.';
  assert.deepEqual(lsSymbols([sym('Z_FM', 12, [0, 0], [2, 12])], fm), [{ name: 'Z_FM', startLine: 1, endLine: 3, kind: 'function' }]);
  assert.deepEqual(lsSymbols(answer, program, { kinds: ['form'] }).map(symbol => symbol.name), ['F_ONE']);
  assert.deepEqual(lsSymbols(answer, program, { namePattern: '^c' }).map(symbol => symbol.name), ['COUNT', 'CHECK']);
  assert.throws(() => lsSymbols(null, fm), /no document symbols/);
});

test('lsSymbols: chained declarations take the chain keyword; INTERFACES is left out; lif~meth is public', () => {
  const source = [
    'class lcl_b definition.',              // 1
    '  public section.',                    // 2
    '    interfaces lif_x.',                // 3
    "    constants c_dot type c value '.'.", // 4
    '    types: ty_a type i,',              // 5
    '           begin of ty_s,',            // 6
    '             f type i,',               // 7
    '           end of ty_s.',              // 8
    'endclass.',                            // 9
    'class lcl_b implementation.',          // 10
    '  method lif_x~go.',                   // 11
    '  endmethod.',                         // 12
    'endclass.',                            // 13
  ].join('\n');
  const symbols = lsSymbols([
    sym('LCL_B', 5, [0, 0], [8, 8], [sym('LIF_X', 11, [2, 4], [2, 20]), sym('C_DOT', 14, [3, 4], [3, 36]), sym('TY_A', 26, [4, 11], [4, 24]), sym('TY_S', 23, [5, 11], [7, 22])]),
    sym('LCL_B', 5, [9, 0], [12, 8], [sym('LIF_X~GO', 6, [10, 2], [11, 12])]),
  ], source);
  assert.deepEqual(symbols.filter(symbol => symbol.kind !== 'class').map(({ name, kind, visibility }) => [name, kind, visibility]), [
    ['C_DOT', 'constant', 'public'], ['TY_A', 'type', 'public'], ['TY_S', 'type', 'public'], ['LIF_X~GO', 'method', 'public'],
  ]);
});

test('lsSymbols feeds the same outline as adt-dev: ranged, grouped by class', () => {
  const text = formatSymbols('abap:zdemo.prog.abap', lsSymbols(answer, program)).result;
  assert.doesNotMatch(text, /no line range/);
  assert.match(text, /LCL_A \(class\): definition 2-7 \(6\), implementation 8-12 \(5\)/);
  assert.match(text, /Forms \(1\)\n {4}F_ONE 13-15 \(3\)/);
  assert.match(text, /Event blocks \(1\)\n {4}START-OF-SELECTION 16-16 \(1\)/);
});

test('adtDevOutlines: class and interface sources only', () => {
  for (const file of ['zcl_a.clas.abap', 'zcl_a.clas.testclasses.abap', 'zif_a.intf.abap']) assert.equal(adtDevOutlines(`abap:/x/${file}`), true);
  for (const file of ['zdemo.prog.abap', 'seok.fugr.seo_clif_access_permission.func.abap', 'seok.fugr.lseoktop.reps.abap', 'x.enho.json']) assert.equal(adtDevOutlines(`abap:/x/${file}`), false);
});
