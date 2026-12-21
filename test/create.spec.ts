import test from 'node:test';
import assert from 'node:assert/strict';
import { WRITE_TYPES, writeTarget, isCanonicalPath, declaredName, requireDeclared, shorttext, requireShorttext, parseTransportChoice, transportRefusal, transportNumberIn, isLocalPackage } from '../src/core/create.ts';

const type = (aff: string) => WRITE_TYPES.find(row => row.aff === aff)!;

test('a Write path names package, object and type; namespaces map to /NS/', () => {
  assert.deepEqual(writeTarget('abap:$TMP/zcl_foo.clas.abap'), { package: '$TMP', file: 'zcl_foo.clas.abap', name: 'ZCL_FOO', type: type('clas') });
  assert.deepEqual(writeTarget('/work/abap:ZSALES/ZIF_SALES.INTF.ABAP'), { package: 'ZSALES', file: 'zif_sales.intf.abap', name: 'ZIF_SALES', type: type('intf') });
  const ns = writeTarget('abap:/ABC/PKG/(abc)cl_foo.clas.abap');
  assert.equal(ns.package, '/ABC/PKG');
  assert.equal(ns.name, '/ABC/CL_FOO');
  assert.equal(writeTarget('abap:zreport.prog.abap').package, undefined);
});

test('a Write path for another type, an include, a bad package or a long name is refused with what to do', () => {
  assert.throws(() => writeTarget('abap:$TMP/zi_view.ddls.asddls'), /abap_object_create/);
  assert.throws(() => writeTarget('abap:$TMP/zcl_foo.clas.testclasses.abap'), /main file/);
  assert.throws(() => writeTarget('abap:$TMP/zcl_foo'), /<name>\.<type>\.abap/);
  assert.throws(() => writeTarget('abap:Local Objects/zcl_foo.clas.abap'), /not a package name/);
  assert.throws(() => writeTarget(`abap:$TMP/z${'x'.repeat(30)}.clas.abap`), /longer than 30/);
});

test('canonical URIs are told apart from Write shorthands', () => {
  assert.ok(isCanonicalPath('abap:/repotree-v1/D/x/zcl_foo.clas.abap'));
  assert.ok(isCanonicalPath('abap://flat/D/zcl_foo.clas.abap'));
  assert.ok(!isCanonicalPath('abap:$TMP/zcl_foo.clas.abap'));
});

test('the declared name comes from the main statement, ignoring comments, DEFERRED and LOAD', () => {
  const clas = [
    '"! <p class="shorttext synchronized">CLASS zcl_wrong DEFINITION</p>',
    '* CLASS zcl_comment DEFINITION.',
    'CLASS zcl_other DEFINITION DEFERRED.',
    'CLASS zcl_foo DEFINITION PUBLIC FINAL CREATE PUBLIC. " CLASS zcl_x DEFINITION',
    'ENDCLASS.',
  ].join('\n');
  assert.equal(declaredName(clas, type('clas')), 'ZCL_FOO');
  assert.equal(declaredName('INTERFACE zif_a LOAD.\nINTERFACE zif_foo PUBLIC.\nENDINTERFACE.', type('intf')), 'ZIF_FOO');
  assert.equal(declaredName('INTERFACE zif_foo.\nENDINTERFACE.', type('intf')), 'ZIF_FOO');
  assert.equal(declaredName('*& Report\nREPORT zfoo LINE-SIZE 80.', type('prog')), 'ZFOO');
  assert.equal(declaredName('PROGRAM zfoo.', type('prog')), 'ZFOO');
  assert.equal(declaredName("WRITE 'CLASS zcl_foo DEFINITION'.", type('clas')), undefined);
  assert.throws(() => requireDeclared(clas, 'ZCL_BAR', type('clas')), /declares ZCL_FOO, but the path names ZCL_BAR/);
  assert.throws(() => requireDeclared('WRITE 1.', 'ZFOO', type('prog')), /no REPORT <name> statement/);
});

test('the description is the ABAP Doc shorttext line, at most 60 characters', () => {
  assert.equal(shorttext('"! <p class="shorttext synchronized">Sales order API</p>\nCLASS zcl_foo DEFINITION.'), 'Sales order API');
  assert.equal(shorttext('  "!<p class="shorttext synchronized" lang="en">  Padded  </p>'), 'Padded');
  assert.equal(shorttext('"! <p class="shorttext">Plain</p>'), 'Plain');
  assert.equal(shorttext('"! Just a comment'), undefined);
  assert.throws(() => requireShorttext('CLASS zcl_foo DEFINITION.', type('clas')), /shorttext synchronized/);
  assert.throws(() => requireShorttext(`"! <p class="shorttext synchronized">${'x'.repeat(61)}</p>`, type('clas')), /61 characters/);
});

test('transport choices are parsed from abap_transport_get_request; the refusal lists them and never picks one', () => {
  const choice = parseTransportChoice({ isRecordingRequired: true, transportRequests: [{ transportRequestNumber: 'A4HK8A2SSK', shortDescription: 'bump', owner: 'USER' }, { owner: 'X' }], informationMessages: ['Object is locked in A4HK8A2SSK'] });
  assert.deepEqual(choice, { recording: true, candidates: [{ number: 'A4HK8A2SSK', owner: 'USER', description: 'bump' }], messages: ['Object is locked in A4HK8A2SSK'] });
  assert.equal(parseTransportChoice({ isRecordingRequired: false, transportRequests: [] }).recording, false);
  const refusal = transportRefusal({ name: 'ZCL_FOO', package: 'ZSALES' }, choice, undefined);
  assert.match(refusal, /A4HK8A2SSK \(USER: bump\)/);
  assert.match(refusal, /ADT: Object is locked/);
  assert.match(refusal, /Nothing was created/);
  assert.match(transportRefusal({ name: 'ZCL_FOO', package: 'ZSALES' }, choice, 'A4HK900001'), /A4HK900001 is not one ADT offers/);
  assert.equal(transportNumberIn('Transport request A4HK900123 created'), 'A4HK900123');
  assert.equal(transportNumberIn('{"transportRequestNumber":"A4HK8A2SSK"}'), 'A4HK8A2SSK');
  assert.ok(isLocalPackage('$TMP') && isLocalPackage('$ZLOCAL') && !isLocalPackage('ZSALES'));
});
