import test from 'node:test';
import assert from 'node:assert/strict';
import { globQuery, globResult, globScopeNote, GLOB_LIMIT } from '../src/core/glob.ts';
import type { FoundObject } from '../src/core/objects.ts';

const rows: FoundObject[] = [
  { name: 'CL_AFF_LOG', type: 'CLAS/OC', description: 'Aff Log' },
  { name: 'IF_AFF_LOG', type: 'INTF/OI', description: 'Log' },
  { name: 'CL_AFF_LOG                          CLAS', type: 'APIS/TYP', description: '' },
  { name: 'CL_AFF_LOG', type: 'CLAS/OC', description: 'Aff Log' },
];

test('path abap:<PACKAGE> and a name pattern become an ADT object search', () => {
  const query = globQuery({ path: 'abap:saff_core', pattern: 'cl_aff_*' });
  assert.deepEqual(query.packages, ['SAFF_CORE']);
  assert.equal(query.adtPattern, 'CL_AFF_*');
  assert.equal(query.objectType, undefined);
});

test('the scope may be in the pattern; a working-directory prefix and **/ are ignored', () => {
  const query = globQuery({ pattern: '/Users/x/abap:SAFF_CORE/**/*.intf.abap' });
  assert.deepEqual(query.packages, ['SAFF_CORE']);
  assert.equal(query.adtPattern, '*');
  assert.equal(query.objectType, 'INTF');
});

test('path abap: or abap:* searches the whole system', () => {
  assert.deepEqual(globQuery({ path: 'abap:', pattern: 'z*' }).packages, []);
  assert.deepEqual(globQuery({ path: 'abap:*', pattern: 'z*' }).packages, []);
});

test('file-level patterns, repotree paths and odd packages are refused with the expected form', () => {
  assert.throws(() => globQuery({ path: 'abap:', pattern: '*.clas.testclasses.abap' }), /matches objects/);
  assert.throws(() => globQuery({ path: 'abap:/repotree-v1/DEV/System%20Library', pattern: '*' }), /not a repotree URI/);
  assert.throws(() => globQuery({ path: 'abap:SA FF', pattern: '*' }), /not a package name/);
});

test('results are sorted abap:<NAME>.<TYPE> entries without API state rows or duplicates', () => {
  const out = globResult(rows, globQuery({ path: 'abap:', pattern: '*_aff_log' }), 5);
  assert.deepEqual(out, { filenames: ['abap:CL_AFF_LOG.CLAS', 'abap:IF_AFF_LOG.INTF'], numFiles: 2, truncated: false, durationMs: 5, totalMatches: 2, countIsComplete: true });
});

test('a type wildcard filters locally; a full ADT page is truncated', () => {
  const out = globResult(rows, globQuery({ path: 'abap:', pattern: '*.cl*' }), 0);
  assert.deepEqual(out.filenames, ['abap:CL_AFF_LOG.CLAS']);
  const full = Array.from({ length: GLOB_LIMIT }, (_, i) => ({ name: `Z${i}`, type: 'CLAS/OC', description: '' }));
  assert.equal(globResult(full, globQuery({ path: 'abap:', pattern: 'z*' }), 0).truncated, true);
});

test('the scope note names subpackages, or says there are none', () => {
  const devc = (...names: string[]) => names.map(name => ({ name, type: 'DEVC/K', description: '' }));
  assert.deepEqual(globScopeNote(undefined, undefined), { where: 'in the whole system' });
  assert.deepEqual(globScopeNote('SAFF_CORE', devc('SAFF_CORE')), { where: 'in package SAFF_CORE only (it has no subpackages)' });
  const some = globScopeNote('SAFF_CORE', devc('SAFF_CORE', 'SAFF_Z', 'SAFF_A'));
  assert.equal(some.where, 'in package SAFF_CORE and its subpackages SAFF_A, SAFF_Z');
  assert.match(some.hint!, /not necessarily SAFF_CORE/);
  assert.match(globScopeNote('SAFF_CORE', undefined).where, /could not be listed/);
  assert.match(globScopeNote('P', devc(...Array.from({ length: 50 }, (_, i) => `P${i}`))).where, /, and more$/);
});

// ADT types function modules FUGR/FF; Glob named them .FUGR and a .func pattern found none.
test('function modules (FUGR/FF) are listed as .FUNC and match a .func pattern', () => {
  const rows: FoundObject[] = [
    { name: 'RS_TESTDATA_GET', type: 'FUGR/FF', description: '' },
    { name: 'RS_TESTDATA_GET_SEQUENCE_FUNC', type: 'FUGR/FF', description: '' },
    { name: 'RS_TESTDATA', type: 'FUGR/F', description: '' },
  ];
  assert.deepEqual(globResult(rows, globQuery({ path: 'abap:', pattern: 'RS_TESTDATA*' }), 1).filenames,
    ['abap:RS_TESTDATA.FUGR', 'abap:RS_TESTDATA_GET.FUNC', 'abap:RS_TESTDATA_GET_SEQUENCE_FUNC.FUNC']);
  assert.deepEqual(globResult(rows, globQuery({ path: 'abap:', pattern: 'RS_TESTDATA*.func' }), 1).filenames,
    ['abap:RS_TESTDATA_GET.FUNC', 'abap:RS_TESTDATA_GET_SEQUENCE_FUNC.FUNC']);
});
