// The scan's failure line (computerimport.ts `scanFailure`, routes/computerimport.ts), kept apart from the full route
// test whose setup links the kit binary (not possible for an unprivileged Windows user).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFailure } from './routes/computerimport.ts';

test('scanFailure keeps a long error line whole at 200 characters', () => {
  assert.equal(scanFailure(`${'e'.repeat(199)}\u{1F600}tail\n`), 'e'.repeat(199));
});
