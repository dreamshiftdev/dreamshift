// A forward is not a reply: holding, cancelling or failing it must not change the conversation's state, unread flag,
// snooze or draft, nor mirror such a change to Gmail. giveBack() applied the failure fields ({ state: 'needs', unread:
// true, snoozeUntil: null }) to forwards too, so a failed or too-late forward moved a Done thread back to Needs you,
// cleared its snooze and mirrored that to Gmail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inboxforward-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';

const inbox = await import('./inbox.ts');
const out = await import('./inboxsend.ts');

let now = Date.UTC(2026, 11, 9, 10, 0);
let fail = true;
const mirrors: { before: unknown; after: unknown }[] = [];
out.startOutbox(
  {
    send: async () => (fail ? { ok: false, error: 'Gmail says no' } : { ok: true, messageId: '<m2@example.com>' }),
    mirror: async (_p, before, after) => void mirrors.push({ before, after }),
    now: () => now,
  },
  { timer: false },
);

const src = inbox.addSource(null, { channel: 'email', account: 'me@example.com', connector: 'google-demo' }).source;
const threadId = inbox.upsertThread(null, { source: src.id, ext: 't-fwd', subject: 'Pricing', messages: [{ id: 'm1', from: 'Ann', at: now - 1000, text: 'Price list' }] }).id;

test('a failed forward leaves a Done threads state, unread, snooze and Gmail mirror untouched', async () => {
  const snooze = now + 3_600_000;
  inbox.updateThread(null, threadId, { state: 'done', unread: false, snoozeUntil: snooze }, 'person');
  const before = inbox.findThread(null, threadId)!;
  mirrors.length = 0;
  fail = true;
  await out.createSend(null, {
    key: 'forward-fail-1', kind: 'reply', thread: threadId, sendAt: now + 60_000,
    body: { mode: 'forward', msg: 'm1', to: 'team@example.com', text: 'For review' },
  });
  now += 61_000;
  await out.tickOut(null, now);
  const item = out.readOut(null).items.find((i) => i.id === 'forward-fail-1')!;
  assert.equal(item.state, 'failed', 'the outbox item failed');
  const after = inbox.findThread(null, threadId)!;
  assert.deepEqual([after.state, after.unread, after.snoozeUntil], [before.state, before.unread, before.snoozeUntil], 'the conversation is unchanged');
  assert.equal(mirrors.length, 0, 'nothing mirrored to Gmail');
});

test('a forward that comes too late also leaves the conversation untouched', async () => {
  const snooze = now + 7_200_000;
  inbox.updateThread(null, threadId, { state: 'done', unread: false, snoozeUntil: snooze }, 'person');
  mirrors.length = 0;
  await out.createSend(null, {
    key: 'forward-late-1', kind: 'reply', thread: threadId, sendAt: now + 60_000,
    body: { mode: 'forward', msg: 'm1', to: 'team@example.com', text: 'For review' },
  });
  now += 3 * 24 * 3_600_000;
  await out.tickOut(null, now);
  const item = out.readOut(null).items.find((i) => i.id === 'forward-late-1')!;
  assert.equal(item.state, 'failed');
  const after = inbox.findThread(null, threadId)!;
  assert.deepEqual([after.state, after.unread, after.snoozeUntil], ['done', false, snooze]);
  assert.equal(mirrors.length, 0);
});
