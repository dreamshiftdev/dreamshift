import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('a monthly budget with cents passes the browser check in Bot settings, so Save works (#8681)', () => {
  const src = readFileSync(new URL('./Bots.tsx', import.meta.url), 'utf8');
  const field = src.match(/<Input id=\{budgetId\}[^\n]*/)?.[0] ?? '';
  // Without a step, a number field takes whole numbers only and the form does not submit.
  assert.match(field, /step="any"/);
});
