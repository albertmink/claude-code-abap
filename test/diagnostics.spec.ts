import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCheck, diagnosticsContext, DIAGNOSTIC_LINES } from '../src/core/diagnostics.ts';

const BASE = 'abap:/repotree-v1/DEV_000_USER_EN/sap/bc/adt/oo/classes/zcl_foo/';
// adt-dev's text (AbapCheckMcpTool): headline, common prefix, per-file suffixes, "line:offset text" rows.
const REPLY = `Errors:

${BASE}

zcl_foo.clas.abap
8:4 "WRIT" is not a valid ABAP statement.
12:0 Statement is not accessible.

zcl_foo.clas.testclasses.abap
3:2 Field "LV_X" is unknown.

Warnings:

${BASE}zcl_foo.clas.abap
20:6 The variable "LV_Y" is not used.`;

test('the check reply becomes findings, with one-based columns and each file resolved', () => {
  assert.deepEqual(parseCheck(REPLY), [
    { severity: 'error', file: `${BASE}zcl_foo.clas.abap`, line: 8, column: 5, message: '"WRIT" is not a valid ABAP statement.' },
    { severity: 'error', file: `${BASE}zcl_foo.clas.abap`, line: 12, column: 1, message: 'Statement is not accessible.' },
    { severity: 'error', file: `${BASE}zcl_foo.clas.testclasses.abap`, line: 3, column: 3, message: 'Field "LV_X" is unknown.' },
    { severity: 'warning', file: `${BASE}zcl_foo.clas.abap`, line: 20, column: 7, message: 'The variable "LV_Y" is not used.' },
  ]);
  assert.deepEqual(parseCheck('Check successful'), []);
  assert.equal(parseCheck('{"messages":[]}'), undefined);
  assert.equal(parseCheck('Project could not be determined'), undefined);
});

test('the model reads the findings as diagnostics, per file, errors first, and that activation must wait', () => {
  const text = diagnosticsContext(parseCheck(REPLY)!, `${BASE}zcl_foo.clas.abap`, 'DEV_000_USER_EN');
  assert.equal(text, [
    'Syntax check after save: 3 errors, 1 warning.',
    '', 'abap:ZCL_FOO.clas.abap:',
    '  ✘ [Line 8:5] "WRIT" is not a valid ABAP statement.',
    '  ✘ [Line 12:1] Statement is not accessible.',
    '  ⚠ [Line 20:7] The variable "LV_Y" is not used.',
    '', 'abap:ZCL_FOO.clas.testclasses.abap:',
    '  ✘ [Line 3:3] Field "LV_X" is unknown.',
    '', 'The edit is saved, but the object cannot be activated until the errors are fixed.',
  ].join('\n'));
  assert.equal(diagnosticsContext([], `${BASE}zcl_foo.clas.abap`, 'DEV_000_USER_EN'), "Syntax check after save: no errors or warnings in abap:ZCL_FOO.clas.abap's object.");
  const many = Array.from({ length: DIAGNOSTIC_LINES + 5 }, (_, i) => ({ severity: 'warning' as const, file: '', line: i + 1, column: 1, message: 'w' }));
  assert.match(diagnosticsContext(many, `${BASE}zcl_foo.clas.abap`, 'DEV_000_USER_EN'), /… and 5 more\.$/);
});

test('a single file: the reply names its whole URI where the common prefix goes (captured from a test system)', () => {
  const uri = 'abap:/repotree-v1/A4H_001_DEVELOPER_EN/Local%20Objects%20%28%24TMP%29/USER/Source%20Code%20Library/Classes/ZCL_CCABAP_DIAG/zcl_ccabap_diag.clas.abap';
  const reply = `Errors:\n\n${uri}\n17:4 The statement "WRIT" is not expected. A correct similar statement is "WRITE".`;
  assert.deepEqual(parseCheck(reply), [{ severity: 'error', file: uri, line: 17, column: 5, message: 'The statement "WRIT" is not expected. A correct similar statement is "WRITE".' }]);
  assert.match(diagnosticsContext(parseCheck(reply)!, uri, 'A4H_001_DEVELOPER_EN'), /\nabap:ZCL_CCABAP_DIAG\.clas\.abap:\n  ✘ \[Line 17:5\] The statement "WRIT"/);
});

test('ADT 1.2.1: "Syntax check completed with errors" with "- message [Ln, Col]" rows, columns zero-based (captured from a test system)', () => {
  const uri = 'abap:/repotree-v1/A4H_001_DEVELOPER/Local%20Objects%20%28%24TMP%29/USER/Source%20Code%20Library/Classes/ZCL_COFFEE/zcl_coffee.clas.abap';
  const reply = `Syntax check completed with errors:\n\n${uri}\n  - Field "UNDEFINED_THING" is unknown. [Ln 42, Col 14]`;
  assert.deepEqual(parseCheck(reply), [{ severity: 'error', file: uri, line: 42, column: 15, message: 'Field "UNDEFINED_THING" is unknown.' }]);
  assert.equal(parseCheck('Syntax check completed with errors:\n\nsomething unexpected'), undefined);
});

