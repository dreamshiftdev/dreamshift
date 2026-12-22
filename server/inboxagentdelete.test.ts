// Inbox channels and conversations: deleting a channel removes its settings, sync state and every stored thread;
// deleting a thread removes its messages and drafts. An agent's api call must not do either; the person's click does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inbox-delete-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_SECRETS = 'file';
delete process.env.TASKDESK_MODE;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const inbox = await import('./inbox.ts');
const { callApi } = await import('./tools.ts');
const person = { person: null, actor: { kind: 'system' as const } };
const agent = { person: null, actor: { kind: 'system' as const }, via: 'task-1234' };

test('an agent cannot delete an Inbox channel or conversation; the person still can', async () => {
  const src = inbox.addSource(null, { channel: 'email', account: 'me@example.com' }).source;
  const thread = inbox.upsertThread(null, { source: src.id, ext: 'e1', subject: 'Hello', messages: [{ id: 'm1', from: 'Ann', at: 1000, text: 'Hi' }] });

  assert.equal((await callApi(agent, 'DELETE', `/api/inbox/threads/${thread.id}`, {})).status, 403);
  assert.ok(inbox.findThread(null, thread.id), 'the conversation is still there');
  assert.equal((await callApi(agent, 'DELETE', `/api/inbox/sources/${src.id}`, {})).status, 403);
  assert.ok(inbox.readInbox(null).sources.some((s) => s.id === src.id), 'the channel is still there');

  assert.equal((await callApi(person, 'DELETE', `/api/inbox/threads/${thread.id}`, {})).status, 200);
  assert.equal(inbox.findThread(null, thread.id), undefined);
  assert.equal((await callApi(person, 'DELETE', `/api/inbox/sources/${src.id}`, {})).status, 200);
  assert.equal(inbox.readInbox(null).sources.length, 0);
});
