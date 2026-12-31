import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-srv-ready-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNTS = 'WORK,PERSONAL';
process.env.TASKDESK_ACCOUNT_WORK_TOKEN = 't-work';
process.env.TASKDESK_ACCOUNT_PERSONAL_TOKEN = 't-personal';

// Seed state where active ('personal') is limited in the future, while 'work' has already reset
fs.writeFileSync(
  path.join(dir, 'server-accounts.json'),
  JSON.stringify({
    active: 'personal',
    limited: { personal: Date.now() + 3_600_000, work: Date.now() - 1000 },
    rejected: {},
  }),
);

const { serverAccountReady, serverLimitHit } = await import('./accounts.ts');

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('single-user serverAccountReady returns true when any account is usable under auto-switch', () => {
  // Active ('personal') is still limited, but 'work' is usable -> must return true
  assert.equal(serverAccountReady(), true);

  // When all accounts are limited, serverAccountReady must return false
  serverLimitHit('work', Date.now() + 3_600_000, false);
  assert.equal(serverAccountReady(), false);
});
