import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeDestination, destinationOfUri, isDestinationId, offeredDestinations, parseDestinationList, resolveDestination, splitList } from '../src/core/destinations.ts';

const TABLE = `| Destination ID | System ID | Client Number | Logged In User | Language | Is Logged In |
| --- | --- | --- | --- | --- | --- |
| SBX | SBX | 000 | USER | EN | Yes |
| TS1_001_USER_EN | TS1 | 001 | USER | EN | No |
| A4H_000_USER_EN | A4H | 000 | USER | EN | Yes |
`;

test('parses adt-dev\'s Markdown destination table, logged-in column included', () => {
  assert.deepEqual(parseDestinationList(TABLE), [
    { id: 'SBX', system: 'SBX', loggedIn: true }, { id: 'TS1_001_USER_EN', system: 'TS1', loggedIn: false }, { id: 'A4H_000_USER_EN', system: 'A4H', loggedIn: true },
  ]);
});

test('parses adt-dev\'s bare list of logged-on destination IDs, as text or as an array', () => {
  const expected = [
    { id: 'DEV_001_USER_EN', system: 'DEV', loggedIn: true }, { id: 'UXA_000_USER', system: 'UXA', loggedIn: true }, { id: 'SBX', system: 'SBX', loggedIn: true },
  ];
  assert.deepEqual(parseDestinationList('[DEV_001_USER_EN, UXA_000_USER, SBX]'), expected);
  assert.deepEqual(parseDestinationList('["DEV_001_USER_EN","UXA_000_USER","SBX"]'), expected);
  assert.deepEqual(parseDestinationList(['DEV_001_USER_EN', 'UXA_000_USER', 'SBX']), expected);
  assert.deepEqual(parseDestinationList('[]'), []);
  assert.deepEqual(parseDestinationList('[not a list, of ids]'), []);
  const known = parseDestinationList('[DEV_001_USER_EN, UXA_000_USER, SBX]');
  assert.deepEqual(completeDestination('ux', known, []).map(d => d.id), ['UXA_000_USER']);
  assert.equal(resolveDestination('uxa', known)?.id, 'UXA_000_USER');
});

test('parses structured rows and ignores unusable results', () => {
  assert.deepEqual(parseDestinationList({ destinations: [{ destinationId: 'A_1', isLoggedIn: true }, { id: 'bad id' }] }), [{ id: 'A_1', system: undefined, loggedIn: true }]);
  assert.deepEqual(parseDestinationList('no table here'), []);
  assert.deepEqual(parseDestinationList(undefined), []);
});

test('reads the destination of a canonical URI only', () => {
  assert.equal(destinationOfUri('abap:/repotree-v1/A4H_000_USER_EN/sap/bc/adt/oo/interfaces/if_aff_log/if_aff_log.intf.abap'), 'A4H_000_USER_EN');
  assert.equal(destinationOfUri('abap:/flat/A4H_000_USER_EN/if_aff_log.intf.abap'), 'A4H_000_USER_EN');
  assert.equal(destinationOfUri('abap:IF_AFF_LOG.INTF'), undefined);
  assert.equal(destinationOfUri('/tmp/x.abap'), undefined);
  assert.equal(destinationOfUri(42), undefined);
});

test('destination IDs are one segment', () => {
  assert.equal(isDestinationId('DEV_000_USER_EN'), true);
  for (const bad of ['', 'a/b', 'a b', 'a?b', undefined]) assert.equal(isDestinationId(bad), false);
});

const KNOWN = [
  { id: 'SBX', system: 'SBX', loggedIn: true },
  { id: 'A4H_000_USER_DE', system: 'A4H', loggedIn: false },
  { id: 'A4H_000_USER_EN', system: 'A4H', loggedIn: true },
  { id: 'TST_001_USER_EN', system: 'TST', loggedIn: false },
];

test('a system ID resolves to its logged-in destination; an exact ID wins', () => {
  assert.equal(resolveDestination('A4H', KNOWN)?.id, 'A4H_000_USER_EN');
  assert.equal(resolveDestination('a4h', KNOWN)?.id, 'A4H_000_USER_EN');
  assert.equal(resolveDestination('A4H_000_USER_DE', KNOWN)?.id, 'A4H_000_USER_DE');
  assert.equal(resolveDestination('SBX', KNOWN)?.id, 'SBX');
  assert.equal(resolveDestination('TST', KNOWN)?.id, 'TST_001_USER_EN');
  assert.equal(resolveDestination('QAS', KNOWN), undefined);
  assert.equal(resolveDestination('', KNOWN), undefined);
});

test('with nothing listed, a well-formed ID passes as is', () => {
  assert.equal(resolveDestination('DEV_000_USER_EN', [])?.id, 'DEV_000_USER_EN');
  assert.equal(resolveDestination('a/b', []), undefined);
});

test('offered names resolve in order, without duplicates or unknowns', () => {
  assert.deepEqual(offeredDestinations(splitList('A4H, QAS,SBX TST; A4H_000_USER_EN'), KNOWN).map(d => d.id), ['A4H_000_USER_EN', 'SBX', 'TST_001_USER_EN']);
});

test('completes a prefix by destination or system ID, offered then logged-in first', () => {
  const known = parseDestinationList(TABLE);
  const ids = (prefix: string, offered = [] as any[]) => completeDestination(prefix, known, offered).map(d => d.id);
  assert.deepEqual(ids('a'), ['A4H_000_USER_EN']);
  assert.deepEqual(ids(''), ['SBX', 'A4H_000_USER_EN', 'TS1_001_USER_EN']);
  assert.deepEqual(ids('', [known[1]]), ['TS1_001_USER_EN', 'SBX', 'A4H_000_USER_EN']);
  assert.deepEqual(ids('ts1_'), ['TS1_001_USER_EN']);
  assert.deepEqual(ids('zz'), []);
});
