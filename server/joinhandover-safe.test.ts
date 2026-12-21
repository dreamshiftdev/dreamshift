// Join handover: the safe detail line (routes/joinhandover.ts safeDetail), tested purely.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeDetail } from './routes/joinhandover.ts';

test('safeDetail keeps a long detail whole at 160 characters', () => {
  assert.equal(safeDetail(`${'a'.repeat(159)}\u{1F600}tail`), 'a'.repeat(159));
});
