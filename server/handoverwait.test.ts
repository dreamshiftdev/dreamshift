// A task waiting to resume by itself for the old owner (usage-limit reset / fallback, crash retry) must not carry that
// wait to the new owner after a handover: the old wake-ups and limit fields would start a turn as the new owner with
// their accounts unseen. The move ends the wait and brings the task to the new owner's Needs you.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-handoverwait-'));
const data = path.join(dir, 'data');
const homes = path.join(dir, 'home');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
for (const u of ['td-ann', 'td-bob']) fs.mkdirSync(path.join(homes, u, 'Source'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = homes;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];

const person = (id: string, name: string, admin: boolean) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', false), person('bob', 'Bob', false)] }));

const store = await import('./store.ts');
const { handoverOffer, takeHandover } = await import('./handover.ts');
const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const move = (id: string) => {
  const offer = handoverOffer(ann, store.getTask(id)!, 'bob');
  assert.equal('error' in offer, false, JSON.stringify(offer));
  const taken = takeHandover(bob, store.getTask(id)!);
  assert.equal('error' in taken, false, JSON.stringify(taken));
  return store.getTask(id)!;
};

test('a task waiting at a usage limit hands over cleared and stopped for the new owner', () => {
  const cwd = path.join(homes, 'td-ann', 'Source');
  const t = store.createTask({ prompt: 'Run', cwd, model: 'opus', owner: 'ann', title: 'Limit wait' });
  const due = Date.now() + 3_600_000;
  store.updateTask(t.id, {
    status: 'input', pending: 'limit', limitResetsAt: due, limitLogin: false, limitNoModel: false, limitSignedOut: false,
    limitFailed: 'Claude', limitRemoved: 'codex', limitFrom: { provider: 'claude', model: 'opus', until: due },
    googleVerificationAt: due, providerRetryAt: { claude: null },
    wakeups: { due: [{ reason: 'reset', at: due, provider: 'claude' }], tries: { crash: 2 } },
  });
  const moved = move(t.id);
  assert.equal(moved.owner, 'bob');
  assert.equal(moved.wakeups ?? null, null);
  assert.equal(moved.limitResetsAt ?? null, null);
  assert.equal(moved.limitFrom ?? null, null);
  assert.equal(moved.limitLogin ?? null, null);
  assert.equal(moved.limitNoModel ?? null, null);
  assert.equal(moved.limitSignedOut ?? null, null);
  assert.equal(moved.limitFailed ?? null, null);
  assert.equal(moved.limitRemoved ?? null, null);
  assert.equal(moved.googleVerificationAt ?? null, null);
  assert.equal(moved.providerRetryAt ?? null, null);
  assert.deepEqual([moved.status, moved.pending], ['input', 'stopped'], 'the old wait does not resume as the new owner');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'status' && /handover|wait/i.test(e.text)));
});

test('a task waiting for a crash retry hands over cleared and stopped for the new owner', () => {
  const cwd = path.join(homes, 'td-ann', 'Source');
  const t = store.createTask({ prompt: 'Run', cwd, model: 'opus', owner: 'ann', title: 'Retry wait' });
  const due = Date.now() + 60_000;
  store.updateTask(t.id, {
    status: 'working', busy: false, sessionId: null, lostSession: true,
    wakeups: { due: [{ reason: 'retry', at: due, note: 'Continue where you stopped.' }], tries: { crash: 1 } },
  });
  const moved = move(t.id);
  assert.equal(moved.owner, 'bob');
  assert.equal(moved.wakeups ?? null, null);
  assert.equal(moved.lostSession ?? null, null);
  assert.deepEqual([moved.status, moved.pending], ['input', 'stopped']);
});
