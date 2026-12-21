import test from 'node:test';
import assert from 'node:assert/strict';
import { objectKey, covers, destinationParts, abapStateBlock } from '../src/core/session-info.ts';

test('an identifier names its object: includes and function modules collapse into it', () => {
  assert.equal(objectKey({ uri: 'abap:/repotree-v1/D/sap/bc/adt/oo/classes/zcl_foo/zcl_foo.clas.testclasses.abap' }), 'ZCL_FOO.CLAS');
  assert.equal(objectKey({ uri: 'abap:/repotree-v1/D/x/%28bobf%29cl_lib.clas.abap' }), '/BOBF/CL_LIB.CLAS');
  assert.equal(objectKey({ affFileName: 'zfoo.fugr.z_run.func.abap' }), 'ZFOO.FUGR');
  assert.equal(objectKey({ objectName: 'zif_a', objectType: 'intf' }), 'ZIF_A.INTF');
  assert.equal(objectKey({ objectName: 'zif_a' }), 'ZIF_A');
  assert.equal(objectKey({ uri: '/sap/bc/adt/oo/classes/zcl_foo' }), 'ZCL_FOO');
  assert.equal(objectKey({}), undefined);
});

test('an activated name covers the saved object, its type only checked when both have one', () => {
  assert.ok(covers('ZCL_FOO', 'ZCL_FOO.CLAS'));
  assert.ok(covers('ZCL_FOO.CLAS', 'ZCL_FOO.CLAS'));
  assert.ok(!covers('ZCL_FOO.INTF', 'ZCL_FOO.CLAS'));
  assert.ok(!covers('ZCL_FOOBAR', 'ZCL_FOO.CLAS'));
});

test('a destination ID splits into system, client, user and language', () => {
  assert.deepEqual(destinationParts('A4H_000_MY_USER_EN'), { system: 'A4H', client: '000', user: 'MY_USER', language: 'EN' });
  assert.equal(destinationParts('local-dev'), undefined);
});

test('the block names the destination, the transport and what waits for activation', () => {
  assert.equal(abapStateBlock({ destination: { id: 'A4H_000_USER_EN', loggedIn: true }, inactive: ['ZCL_A.CLAS', 'ZIF_B.INTF'], transportNumber: 'A4HK900123', server: 'adt-dev' }), [
    'ABAP destination: A4H_000_USER_EN (system A4H, client 000, user USER, language EN). abap: paths and ADT MCP server calls (adt-dev, tools mcp__adt-dev__*) go there.',
    'Transport request for Edit and Write: A4HK900123.',
    'Saved in this session, not activated: ZCL_A.CLAS, ZIF_B.INTF.',
  ].join('\n'));
  assert.match(abapStateBlock({ destination: { id: 'X_1', loggedIn: false }, inactive: [] }), /^ABAP destination: X_1, not logged in\.[^]*none configured[^]*activated: none\.$/);
  assert.equal(abapStateBlock({ inactive: [], offered: ['QAS_000_U_EN'] }),
    'ABAP destination: none bound. Offered: QAS_000_U_EN. abap: paths are refused until the user names one; ask, never pick one yourself.');
});

test('the block names the ADT MCP server under any name, in its tool-name spelling', () => {
  assert.match(abapStateBlock({ destination: { id: 'SBX_001_USER_EN' }, inactive: [], server: 'sap adt' }), /calls \(sap adt, tools mcp__sap_adt__\*\) go there\./);
  assert.match(abapStateBlock({ destination: { id: 'SBX_001_USER_EN' }, inactive: [] }), /abap: paths and ADT MCP server calls go there\./);
});

test('the block carries the contract line when adt-dev lacks tools, bound or not', () => {
  const contract = 'adt-dev lacks abap_object_check.';
  assert.ok(abapStateBlock({ destination: { id: 'DEV_000_USER_EN' }, inactive: [], contract }).endsWith(`\n${contract}`));
  assert.ok(abapStateBlock({ inactive: [], contract }).endsWith(`\n${contract}`));
  assert.ok(!abapStateBlock({ inactive: [] }).includes('lacks'));
});
