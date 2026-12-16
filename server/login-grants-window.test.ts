// Login grants: open (pending/approving) and live (active) grants always stay in the web/phone/live lists; only ended
// grants are capped to the last 20.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logingrants-window-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.HOME = dir;
process.env.TASKDESK_KIT_SECRETS = 'file';

const sl = await import('./sitelogins.ts');
const { _openRequests } = await import('./routes/sitelogins.ts');
const { liveAccesses } = await import('./liveaccess.ts');

test('open and active login grants survive 20 newer ended grants; ended grants keep the last 20', () => {
  const base = Date.now();
  const ask = (taskId: string, at: number, site = 'example.com') =>
    sl.requestLogin({ person: 'alice', taskId, taskTitle: `Task ${taskId}`, reason: `need login ${taskId}`, site, host: site, vaults: ['v1'] }, at).grant;

  sl._reset();
  const oldPending = ask('t-old', base);
  for (let i = 0; i < 25; i++) {
    const g = ask(`t-${i}`, base + 1000 + i, `site${i}.example`);
    sl.denyLogin('alice', g.id, 'phone');
  }
  const grants = sl.loginGrantsOf('alice');
  assert.equal(grants.length, 21, 'one open plus the last 20 ended');
  assert.ok(grants.some((g) => g.id === oldPending.id), 'the open request stays');
  assert.equal(grants.filter((g) => g.state === 'denied').length, 20);
  assert.ok(sl.phoneView('alice').grants.some((g) => g.id === oldPending.id), 'phone payload keeps it');
  assert.ok(_openRequests('alice').some((g) => g.id === oldPending.id), 'web approval list keeps it');

  sl._reset();
  const oldActive = ask('t-live', base);
  oldActive.state = 'active';
  oldActive.decidedAt = base + 50;
  oldActive.until = base + 2 * 3600_000;
  oldActive.by = 'phone';
  for (let i = 0; i < 20; i++) {
    const g = ask(`t2-${i}`, base + 1000 + i, `x${i}.example`);
    sl.denyLogin('alice', g.id, 'phone');
  }
  assert.ok(sl.loginGrantsOf('alice').some((g) => g.id === oldActive.id), 'active grant stays in loginGrantsOf');
  assert.ok(liveAccesses('alice').some((g) => g.id === oldActive.id), 'live access stays');
  assert.ok(sl.phoneView('alice').grants.some((g) => g.id === oldActive.id), 'phone payload keeps active access');
});
