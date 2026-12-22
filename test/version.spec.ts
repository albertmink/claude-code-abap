import test from 'node:test';
import assert from 'node:assert/strict';
import { versionNote } from '../src/core/version.ts';

test('the version note tells saved = active apart from waiting changes', () => {
  assert.match(versionNote('active'), /saved = active/);
  assert.match(versionNote('inactive'), /not yet activated/);
  assert.match(versionNote('unknown'), /could not be read/);
});
