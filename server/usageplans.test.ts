// Which vendors' subscription plans the AI cost page shows as loading (server/routes/usage.ts plansLoading).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLANS_FRESH_MS, plansLoading } from './routes/usage.ts';

const now = 1_800_000_000_000;

test('a vendor whose first lookup still runs is loading', () => {
  assert.deepEqual(plansLoading({ at: {}, busy: new Set(['claude', 'google']) }, now), ['claude', 'google']);
});

test('a vendor whose lookup is done is known, also while the others still run', () => {
  assert.deepEqual(plansLoading({ at: { claude: now - 1000 }, busy: new Set(['google']) }, now), ['google']);
});

test('a fresh earlier lookup counts while a new one runs; an old one does not', () => {
  assert.deepEqual(plansLoading({ at: { claude: now - 60_000, google: now - PLANS_FRESH_MS - 1 }, busy: new Set(['claude', 'google']) }, now), ['google']);
});

test('no lookup running: nothing is loading, whatever its age', () => {
  assert.deepEqual(plansLoading({ at: { claude: now - 86_400_000 }, busy: new Set() }, now), []);
});
