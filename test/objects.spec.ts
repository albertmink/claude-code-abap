import test from 'node:test';
import assert from 'node:assert/strict';
import { ambiguousNameMessage, parseObjectList } from '../src/core/objects.ts';

// abap_repository_search_object for SEOK on a test system, verbatim.
const SEOK = `| Name | Type | Description |
| --- | --- | --- |
| SEOK | TYPE/DG | Services |
| SEOK | FUGR/F | Buffering/Tool interface |
| SEOK | DEVC/K | ABAP Objects Class Builder Services |
| SEOK                                FUGR | APIS/TYP |  |
| SEOK                                TYPE | APIS/TYP |  |
| SEOKEYFLD | DTEL/DE | Indicator: Key Attribute for a Business Object |

APIS/TYP: API Release State of Object, DEVC/K: Package, DTEL/DE: Data Element, FUGR/F: Function Group, TYPE/DG: Type Group`;

test('parseObjectList reads the markdown table with its type legend', () => {
  const rows = parseObjectList(SEOK);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[1], { name: 'SEOK', type: 'FUGR/F', typeName: 'Function Group', description: 'Buffering/Tool interface' });
  assert.deepEqual(parseObjectList({ objects: [{ name: 'A', type: 'CLAS/OC' }] }), [{ name: 'A', type: 'CLAS/OC', description: '' }]);
  assert.deepEqual(parseObjectList('No objects found.'), []);
});

test('ambiguousNameMessage lists the exact-name candidates and the readable shorthands', () => {
  assert.equal(ambiguousNameMessage('SEOK', parseObjectList(SEOK)),
    'SEOK matches several objects: SEOK.TYPE (Type Group), SEOK.FUGR (Function Group), SEOK.DEVC (Package; not a readable source). Use abap:SEOK.TYPE or abap:SEOK.FUGR.');
  assert.equal(ambiguousNameMessage('NOPE', parseObjectList(SEOK)), undefined);
  assert.equal(ambiguousNameMessage('SEOK', [{ name: 'SEOK', type: 'DEVC/K', description: '' }]), 'SEOK matches several objects: SEOK.DEVC (not a readable source).');
});
