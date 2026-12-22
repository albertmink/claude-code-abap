import test from 'node:test';
import assert from 'node:assert/strict';
import { locationHits, hitKind, kindedHits, kindSummary, memberName, firstCall } from '../src/core/where-used.ts';
import { formatLsp, nonAdtDevKinds, symbolFilter } from '../src/core/lsp-format.ts';

const D = 'abap:/repotree-v1/TEST_000_USER_EN/System%20Library/BASIS/SAFF/Source%20Code%20Library/Classes';
const log = `${D}/CL_LOG/cl_log.clas.abap`;
const user = `${D}/CL_USER/cl_user.clas.abap`;
const pinf = 'abap:/repotree-v1/TEST_000_USER_EN/System%20Library/BASIS/SAFF/Package%20Interfaces/SAFF_PUBLIC/saff_public.pinfki.jsonc';

const logSource = [
  'class cl_log definition public.',     // 0
  '  public section.',                   // 1
  '    interfaces if_log.',              // 2
  '    methods: add_error, clear.',      // 3
  'endclass.',                           // 4
  'class cl_log implementation.',        // 5
  '  method if_log~add_error.',          // 6
  '  endmethod.',                        // 7
  'endclass.',                           // 8
];
const userSource = [
  'class cl_user definition inheriting from cl_log.', // 0
  '  public section.',                                // 1
  '    methods add_error redefinition.',              // 2
  'endclass.',                                        // 3
  'class cl_user implementation.',                    // 4
  '  method add_error.',                              // 5
  '    data(log) = new cl_log( ).',                   // 6
  '    log->add_error( ).',                           // 7
  '    call method log->add_error.',                  // 8
  '    data ref type ref to cl_log.',                 // 9
  '  endmethod.',                                     // 10
  'endclass.',                                        // 11
];
const at = (uri: string, line: number, character: number) => ({ uri, line, character });

test('locationHits: Location and LocationLink starts; incomplete entries are skipped', () => {
  assert.deepEqual(locationHits([
    { uri: log, range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } } },
    { targetUri: user, targetRange: { start: { line: 3, character: 0 } }, targetSelectionRange: { start: { line: 3, character: 4 } } },
    { uri: log }, null,
  ]).map(({ uri, line, character }) => ({ uri, line, character })), [at(log, 1, 2), at(user, 3, 4)]);
  assert.deepEqual(locationHits(null), []);
  assert.equal(memberName('if_log~add_error'), 'ADD_ERROR');
});

test('hitKind: from the statement at the hit', () => {
  const kind = (hit: ReturnType<typeof at>, lines: string[], name: string) => hitKind(hit, lines, name);
  assert.equal(kind(at(log, 0, 6), logSource, 'CL_LOG'), 'declaration');
  assert.equal(kind(at(log, 3, 13), logSource, 'ADD_ERROR'), 'declaration');
  assert.equal(kind(at(log, 6, 17), logSource, 'ADD_ERROR'), 'implementation');
  assert.equal(kind(at(user, 0, 40), userSource, 'CL_LOG'), 'use');
  assert.equal(kind(at(user, 2, 12), userSource, 'ADD_ERROR'), 'redefinition');
  assert.equal(kind(at(user, 5, 9), userSource, 'ADD_ERROR'), 'implementation');
  assert.equal(kind(at(user, 7, 9), userSource, 'ADD_ERROR'), 'call');
  assert.equal(kind(at(user, 8, 21), userSource, 'ADD_ERROR'), 'call');
  assert.equal(kind(at(user, 9, 25), userSource, 'CL_LOG'), 'use');
  assert.equal(kind(at(pinf, 0, 0), [], 'CL_LOG'), 'package interface');
  assert.equal(kind(at(user, 40, 0), userSource, 'CL_LOG'), undefined);
});

test('kindedHits: NEW x( ) counted once; files not read keep no kind; summary in a fixed order', () => {
  const hits = [at(log, 0, 6), at(user, 6, 16), at(user, 6, 20), at(user, 9, 25), at(pinf, 0, 0), at(`${D}/CL_X/cl_x.clas.abap`, 3, 3)];
  const sources = new Map([[log, logSource], [user, userSource]]);
  const { hits: kept, folded } = kindedHits(hits, sources, 'CL_LOG');
  assert.equal(folded, 1);
  assert.deepEqual(kept.map(hit => hit.kind), ['declaration', 'use', 'use', 'package interface', undefined]);
  assert.equal(kindSummary(kept), '1 declaration, 2 other uses, 1 package interface entry');
  assert.equal(firstCall(kindedHits([at(user, 5, 9), at(user, 7, 9)], sources, 'ADD_ERROR').hits)?.line, 7);
});

test('formatLsp extras: kinds after positions, skipped hits, summary under the header; main\'s layout otherwise', () => {
  const value = [at(log, 0, 6), at(user, 6, 18), at(user, 6, 22)].map(hit => ({ uri: hit.uri, range: { start: { line: hit.line, character: hit.character }, end: { line: hit.line, character: hit.character + 6 } } }));
  const text = formatLsp('findReferences', log, value, undefined, {
    skip: (_uri, line, character) => line === 6 && character === 18,
    kindOf: (_uri, line) => line === 0 ? '(declaration)' : undefined,
    summary: ['1 declaration, 1 other use. 1 NEW x( ) counted once.'],
  }).result;
  assert.equal(text, [
    '2 references in 2 files, by package.',
    '1 declaration, 1 other use. 1 NEW x( ) counted once.',
    'Files are abap: shorthands for Read, Grep and LSP; positions are line:character, Read with offset=line.',
    'BASIS/SAFF',
    '  abap:cl_log.clas.abap  1:7 (declaration)',
    '  abap:cl_user.clas.abap  7:23',
  ].join('\n'));
  assert.match(formatLsp('goToImplementation', log, [value[0]]).result, /^1 implementation in 1 file, by package\./);
  assert.match(formatLsp('goToImplementation', log, []).result, /^No implementation found/);
});

test('query kinds: forms, functions, modules and event blocks are not kinds of a class outline', () => {
  assert.deepEqual(nonAdtDevKinds(symbolFilter('kind:method,form,eventblock')), ['form', 'eventblock']);
  assert.deepEqual(nonAdtDevKinds(symbolFilter('kind:testmethod ^get_')), []);
  assert.deepEqual(nonAdtDevKinds(undefined), []);
  assert.throws(() => symbolFilter('kind:program'), /Unknown symbol kind/);
});
