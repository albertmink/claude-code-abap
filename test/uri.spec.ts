import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName, fileUri, functionGroupOfMain, isRemotePath, lspPosition, nameReference, remoteUri } from '../src/core/uri.ts';

test('nameReference parses name shorthands and leaves canonical URIs alone', () => {
  assert.deepEqual(nameReference('abap:zcl_foo'), { objectName: 'ZCL_FOO' });
  assert.deepEqual(nameReference('/cwd/abap:ZCL_FOO.clas'), { objectName: 'ZCL_FOO', objectType: 'CLAS' });
  assert.deepEqual(nameReference('abap:/BOBF/CL_LIB.CLAS'), { objectName: '/BOBF/CL_LIB', objectType: 'CLAS' });
  assert.deepEqual(nameReference('abap:zcl_foo.clas.testclasses.abap'), { affFileName: 'zcl_foo.clas.testclasses.abap' });
  for (const uri of ['abap:/repotree-v1/D/x.clas.abap', 'abap:/flat/D/x.clas.abap', 'abap://repotree-v1/D/x.clas.abap', 'abap:/repotree-v1', '/notes.txt', '']) {
    assert.equal(nameReference(uri), undefined, uri);
  }
});

test('nameReference rejects empty names, wildcards, spaces and dangling dots', () => {
  for (const bad of ['abap:', 'abap:   ', 'abap:ZCL_*', 'abap:ZCL FOO', 'abap:ZCL?', 'abap:ZCL#1', 'abap:ZCL_FOO.', 'abap:.CLAS']) {
    assert.throws(() => nameReference(bad), Error, bad);
  }
});

test('nameReference accepts only ABAP file format class includes', () => {
  for (const include of ['locals_imp', 'locals_def']) {
    assert.throws(() => nameReference(`abap:zcl_foo.clas.${include}.abap`), /Unknown class include .*testclasses\|definitions\|implementations/);
  }
  for (const include of ['testclasses', 'definitions', 'implementations', 'macros', 'localtypes']) {
    assert.deepEqual(nameReference(`abap:zcl_foo.clas.${include}.abap`), { affFileName: `zcl_foo.clas.${include}.abap` });
  }
  // The include check is case-insensitive and keeps the spelling.
  assert.deepEqual(nameReference('abap:ZCL_FOO.CLAS.TESTCLASSES.ABAP'), { affFileName: 'ZCL_FOO.CLAS.TESTCLASSES.ABAP' });
  assert.deepEqual(nameReference('abap:zcl_foo.clas.abap'), { affFileName: 'zcl_foo.clas.abap' });
});

test('isRemotePath recognises abap: paths, also behind a working directory', () => {
  assert.equal(isRemotePath('abap:ZCL_FOO'), true);
  assert.equal(isRemotePath('/cwd/abap:/repotree-v1/D/x.clas.abap'), true);
  assert.equal(isRemotePath('/cwd/x.abap'), false);
  for (const value of [undefined, null, 5, {}]) assert.equal(isRemotePath(value), false);
});

test('remoteUri returns the canonical file URI for this destination', () => {
  const file = 'abap:/repotree-v1/D/src/zcl_a.clas.abap';
  assert.equal(remoteUri(file, 'D'), file);
  assert.equal(remoteUri(`/work/dir/${file}`, 'D'), file, 'working directory prefix is dropped');
  assert.equal(remoteUri('abap://repotree-v1/D/src/zcl_a.clas.abap', 'D'), file, 'copied double-slash spelling is canonicalised');
  assert.equal(remoteUri('abap:/repotree-v1/TEST_000_USER_EN/System%20Library/zcl_a.clas.abap', 'TEST_000_USER_EN'),
    'abap:/repotree-v1/TEST_000_USER_EN/System%20Library/zcl_a.clas.abap');
});

test('remoteUri compares the percent-decoded destination', () => {
  assert.equal(remoteUri('abap:/repotree-v1/A%20B/src/x.clas.abap', 'A B'), 'abap:/repotree-v1/A%20B/src/x.clas.abap');
});

test('remoteUri rejects other destinations, repotree prefixes, queries and fragments', () => {
  assert.throws(() => remoteUri('abap:ZCL_FOO', 'D'), /abap:\/repotree-v1/);
  assert.throws(() => remoteUri('/cwd/x.abap', 'D'), /abap:\/repotree-v1/);
  assert.throws(() => remoteUri('abap:/repotree-v1/OTHER/src/x.clas.abap', 'D'), /Expected abap:\/repotree-v1\/D\//);
  assert.throws(() => remoteUri('abap:/other-tree/D/src/x.clas.abap', 'D'), /Expected abap:\/repotree-v1\/D\//);
  assert.throws(() => remoteUri('abap:/repotree-v1/D/src/x.clas.abap?x=1', 'D'), /without a query or fragment/);
  assert.throws(() => remoteUri('abap:/repotree-v1/D/src/x.clas.abap#top', 'D'), /without a query or fragment/);
});

test('remoteUri rejects repository folder URIs (last segment without a dot)', () => {
  for (const folder of ['abap:/repotree-v1/D/System%20Library/SEO', 'abap:/repotree-v1/D/src', 'abap:/repotree-v1/D/src/', 'abap:/repotree-v1/D', 'abap:/repotree-v1/D/']) {
    assert.throws(() => remoteUri(folder, 'D'), /not a repository folder/, folder);
  }
});

test('remoteUri accepts only ABAP file format class include names', () => {
  assert.equal(remoteUri('abap:/repotree-v1/D/src/x.clas.implementations.abap', 'D'), 'abap:/repotree-v1/D/src/x.clas.implementations.abap');
  assert.equal(remoteUri('abap:/repotree-v1/D/src/x.clas.testclasses.abap', 'D'), 'abap:/repotree-v1/D/src/x.clas.testclasses.abap');
  assert.throws(() => remoteUri('abap:/repotree-v1/D/src/x.clas.locals_imp.abap', 'D'), /Unknown class include "locals_imp"/);
});

test('lspPosition converts one-based tool coordinates to zero-based LSP positions', () => {
  assert.deepEqual(lspPosition(1, 1), { line: 0, character: 0 });
  assert.deepEqual(lspPosition(420, 10), { line: 419, character: 9 });
});

test('lspPosition requires positive integers', () => {
  for (const [line, character] of [[0, 1], [1, 0], [-1, 1], [1.5, 1], [1, 2.5], ['1', 1], [1, undefined], [NaN, 1], [Infinity, 1], [null, null]]) {
    assert.throws(() => lspPosition(line, character), /positive, one-based integers/, `${line},${character}`);
  }
});

test('function group files need the AFF form; the common wrong spelling gets the exact name', () => {
  assert.deepEqual(nameReference('abap:seok.fugr.seo_clif_access_permission.func.abap'), { affFileName: 'seok.fugr.seo_clif_access_permission.func.abap' });
  assert.deepEqual(nameReference('abap:seok.fugr.lseokmac.reps.abap'), { affFileName: 'seok.fugr.lseokmac.reps.abap' });
  assert.deepEqual(nameReference('abap:seok.fugr.json'), { affFileName: 'seok.fugr.json' });
  assert.throws(() => nameReference('abap:SEOK.FUGR.seo_clif_access_permission.abap'), /Use abap:seok\.fugr\.seo_clif_access_permission\.func\.abap\./);
  assert.throws(() => nameReference('abap:SEOK.FUGR.SEO_CLIF_ACCESS_PERMISSION'), /Use abap:seok\.fugr\.seo_clif_access_permission\.func\.abap\./);
});

test('a tool row names a remote file by its object, the destination only when it is another', async () => {
  const { displayName } = await import('../src/core/uri.ts');
  const uri = 'abap:/repotree-v1/DEV_000_USER_EN/sap/bc/adt/oo/classes/zcl_foo/zcl_foo.clas.testclasses.abap';
  assert.equal(displayName(uri, 'DEV_000_USER_EN'), 'abap:ZCL_FOO.clas.testclasses.abap');
  assert.equal(displayName(uri, 'QAS_000_USER_EN'), 'abap:ZCL_FOO.clas.testclasses.abap (DEV_000_USER_EN)');
  assert.equal(displayName(uri), 'abap:ZCL_FOO.clas.testclasses.abap');
  assert.equal(displayName('/Users/x/' + uri, 'DEV_000_USER_EN'), 'abap:ZCL_FOO.clas.testclasses.abap');
  assert.equal(displayName('abap:/repotree-v1/D/x/%28bobf%29cl_lib.clas.abap', 'D'), 'abap:/BOBF/CL_LIB.clas.abap');
  assert.equal(displayName('abap:/repotree-v1/D/System%20Library/SEOK/zfoo.fugr.z_run.func.abap', 'D'), 'abap:ZFOO.fugr.z_run.func.abap');
  for (const kept of ['abap:zcl_foo', 'abap:SEOK', 'abap:', '/tmp/local.abap', 'abap:/repotree-v1/D/sap/bc/adt/packages']) assert.equal(displayName(kept, 'D'), kept);
});

// a standalone adt-dev (no VS Code file system) answers abap_object_get_file_uri with bare AFF names.
test('fileUri keeps repotree URIs and turns bare AFF names and flat: URIs into abap:/flat/<destination>/<file>', () => {
  const tree = 'abap:/repotree-v1/D/System%20Library/SEUJ/seuj.fugr.rs_testdata_get.func.abap';
  assert.equal(fileUri(tree, 'D'), tree);
  assert.equal(fileUri('seuj.fugr.rs_testdata_get.func.abap', 'D'), 'abap:/flat/D/seuj.fugr.rs_testdata_get.func.abap');
  assert.equal(fileUri('(bobf)cl_lib.clas.testclasses.abap', 'A B'), 'abap:/flat/A%20B/(bobf)cl_lib.clas.testclasses.abap');
  assert.equal(fileUri('flat:/D/zcl_a.clas.abap', 'D'), 'abap:/flat/D/zcl_a.clas.abap');
  assert.throws(() => fileUri('flat:/OTHER/zcl_a.clas.abap', 'D'), /Expected abap:\/repotree-v1\/D\//);
  assert.throws(() => fileUri('zcl_a.clas.unknown.abap', 'D'), /Unknown class include/);
  assert.throws(() => fileUri('/sap/bc/adt/oo/classes/zcl_a', 'D'), /abap:\/repotree-v1/);
});

test('flat URIs are canonical: remoteUri accepts them, displayName shortens them', () => {
  const flat = 'abap:/flat/D/seuj.fugr.rs_testdata_get.func.abap';
  assert.equal(remoteUri(`C:\\work\\${flat}`, 'D'), flat);
  assert.equal(remoteUri('abap://flat/D/seuj.fugr.rs_testdata_get.func.abap', 'D'), flat);
  assert.throws(() => remoteUri('abap:/flat/D', 'D'), /not a repository folder/);
  assert.equal(displayName(flat, 'D'), 'abap:SEUJ.fugr.rs_testdata_get.func.abap');
  assert.equal(displayName(flat, 'E'), 'abap:SEUJ.fugr.rs_testdata_get.func.abap (D)');
});

test('functionGroupOfMain names the group of a function group main program, namespaced too, and nothing else', () => {
  const base = 'abap:/repotree-v1/A4H_000_USER/System%20Library/BASIS/SEOK/Source%20Code%20Library/Function%20Groups/SEOK/';
  assert.equal(functionGroupOfMain(`${base}seok.fugr.saplseok.reps.abap`), 'SEOK');
  // As a test system names /BOBF/BUF_DAC_GEN_UTILS (2026-12-21).
  assert.equal(functionGroupOfMain(`${base}%28bobf%29buf_dac_gen_utils.fugr.%28bobf%29saplbuf_dac_gen_utils.reps.abap`), '/BOBF/BUF_DAC_GEN_UTILS');
  for (const file of ['seok.fugr.lseoktop.reps.abap', 'seok.fugr.seo_clif_access_permission.func.abap', 'seok.fugr.saplseok.reps.json', 'seok.fugr.saplseow.reps.abap', 'zcl_foo.clas.abap']) {
    assert.equal(functionGroupOfMain(`${base}${file}`), undefined, file);
  }
});
