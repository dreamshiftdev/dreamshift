// Own Codex logins are renewed before Codex's 8 days, so a shared copy never renews the single-use refresh token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-codexfresh-'));
const { needsRenewal, freshRound, FRESH_DAYS } = await import('./codexfresh.ts');
const { readAuthEvents } = await import('./authevents.ts');

const DAY = 864e5;
const now = Date.now();
const own = (days: number | null) => ({ exists: true, hasRefreshToken: true, apiKey: false, lastRefresh: days === null ? null : now - days * DAY });

test('needsRenewal: only an own ChatGPT login whose last renewal is FRESH_DAYS old', () => {
  assert.equal(needsRenewal(own(FRESH_DAYS - 0.5), now), false);
  assert.equal(needsRenewal(own(FRESH_DAYS), now), true);
  assert.equal(needsRenewal(own(9), now), true);
  assert.equal(needsRenewal(own(null), now), true, 'no last_refresh: renew');
  assert.equal(needsRenewal({ ...own(9), apiKey: true }, now), false, 'an API key login has no refresh token to keep');
  assert.equal(needsRenewal({ ...own(9), hasRefreshToken: false }, now), false);
  assert.equal(needsRenewal({ exists: false }, now), false, 'not signed in');
  assert.equal(needsRenewal({}, now), false, 'facts unreadable');
});

test('freshRound renews only the old logins, one after the other, and logs each result', async () => {
  const files = new Map<string, Record<string, string | number | boolean | null>>([
    ['tim/codex', own(7)],
    ['tim/codex-2', own(2)],
    ['ann/codex', own(8.5)],
    ['ann/codex-2', own(10)],
  ]);
  const renewed: string[] = [];
  let open = 0;
  const done = await freshRound({
    targets: () => [...files.keys()].map((k) => ({ id: k.split('/')[1], kind: 'codex', person: k.split('/')[0] })),
    facts: async (t) => files.get(`${t.person}/${t.id}`)!,
    renew: async (t) => {
      assert.equal(open++, 0, 'one renewal at a time');
      const key = `${t.person}/${t.id}`;
      renewed.push(key);
      // ann/codex-2: Codex answers but writes nothing (a refused refresh): logged as failed.
      if (key !== 'ann/codex-2') files.set(key, { ...files.get(key)!, lastRefresh: now });
      open--;
      return true;
    },
    now: () => now,
  });
  assert.deepEqual(renewed, ['tim/codex', 'ann/codex', 'ann/codex-2']);
  assert.deepEqual(done, ['tim/codex', 'ann/codex']);
  const rows = readAuthEvents(now - DAY, now + DAY, null);
  assert.deepEqual(rows.map((r) => `${r.person}/${r.account} ${r.kind}`), ['tim/codex renewed', 'ann/codex renewed', 'ann/codex-2 renew_failed']);
  assert.equal(rows[0].detail?.ageDays, 7);
});

test('freshRound goes on after a failing check', async () => {
  const done = await freshRound({
    targets: () => [{ id: 'codex', kind: 'codex', person: 'a' }, { id: 'codex', kind: 'codex', person: 'b' }],
    facts: async (t) => {
      if (t.person === 'a') throw new Error('wrapper refused');
      return own(9);
    },
    renew: async () => true,
    now: () => now,
  });
  assert.deepEqual(done, [], 'b renewed in Codex but the file did not move: not counted');
});
