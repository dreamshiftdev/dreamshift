// A snoozed Inbox conversation is one with its session's reminder (inbox.snoozeSession sets task.remindAt). Holding a
// reply or Send later on it clears the conversation's snooze; that must clear the session's reminder too, and a
// cancelled or failed send must restore/clear it with the conversation, or the old reminder fires on an answered chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inbox-snooze-reply-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const inbox = await import('./inbox.ts');
const store = await import('./store.ts');
const out = await import('./inboxsend.ts');

let now = Date.UTC(2027, 0, 9, 10, 0);
let fail = false;
out.startOutbox(
  {
    send: async () => (fail ? { ok: false, error: 'Gmail says no' } : { ok: true, messageId: '<ok@example.com>' }),
    mirror: async () => {},
    now: () => now,
  },
  { timer: false },
);

const src = inbox.addSource(null, { channel: 'email', account: 'me@example.com', connector: 'google-demo' }).source;
const thread = inbox.upsertThread(null, { source: src.id, ext: 'snooze-reply', subject: 'Pricing', messages: [{ id: 'm1', from: 'Ann', at: now - 1000, text: 'Price list?' }] });
const task = store.createTask({ prompt: 'x', cwd: dir, channel: 'inbox', title: 'Ann' } as never);
inbox.linkThreadTask(null, thread.id, task.id);
store.updateTask(task.id, { status: 'input' });

const snooze = () => {
  const until = now + 3_600_000;
  const t = inbox.updateThread(null, thread.id, { state: 'needs', unread: true, snoozeUntil: until }, 'person');
  inbox.snoozeSession(t);
  assert.equal(store.getTask(task.id)!.remindAt, until, 'the snooze sets the session reminder');
  return until;
};

test('holding a reply on a snoozed conversation clears its session reminder', async () => {
  const until = snooze();
  await out.createSend(null, { key: 'reply-snoozed-1', kind: 'reply', thread: thread.id, sendAt: now + 60_000, body: { text: 'Here it is.', mode: 'all' } }); // gitleaks:allow (made-up test key)
  const t = inbox.findThread(null, thread.id)!;
  assert.equal(t.snoozeUntil, undefined, 'the conversation leaves snooze for Done');
  assert.equal(store.getTask(task.id)!.remindAt ?? null, null, 'the session reminder is cleared too');
  now = until - 1;
  await out.tickOut(null, now);
  assert.equal(out.readOut(null).items.find((i) => i.id === 'reply-snoozed-1')!.state, 'sent');
});

test('cancelling a send later restores both the conversation snooze and its session reminder', async () => {
  const until = snooze();
  await out.createSend(null, { key: 'reply-snoozed-2', kind: 'reply', thread: thread.id, sendAt: now + 60_000, body: { text: 'Later reply.', mode: 'all' } }); // gitleaks:allow (made-up test key)
  assert.equal(store.getTask(task.id)!.remindAt ?? null, null);
  await out.cancelSend(null, 'reply-snoozed-2');
  const t = inbox.findThread(null, thread.id)!;
  assert.equal(t.snoozeUntil, until, 'the conversation snooze comes back');
  assert.equal(store.getTask(task.id)!.remindAt, until, 'and the session reminder with it');
});

test('a failed reply on a snoozed conversation clears the session reminder with the snooze', async () => {
  const until = snooze();
  fail = true;
  await out.createSend(null, { key: 'reply-snoozed-3', kind: 'reply', thread: thread.id, sendAt: now + 60_000, body: { text: 'Will bounce.', mode: 'all' } }); // gitleaks:allow (made-up test key)
  assert.equal(store.getTask(task.id)!.remindAt ?? null, null, 'holding already cleared the reminder');
  now += 61_000;
  await out.tickOut(null, now);
  fail = false;
  assert.equal(out.readOut(null).items.find((i) => i.id === 'reply-snoozed-3')!.state, 'failed');
  const t = inbox.findThread(null, thread.id)!;
  assert.equal(t.snoozeUntil, undefined);
  assert.equal(store.getTask(task.id)!.remindAt ?? null, null, 'the failed send leaves no reminder armed for the old snooze');
  assert.ok(until > now);
});
