// Inbox channels: the channel's level (how much an agent may send in the person's name) and the person's own style
// edit are the person's click only; an agent studies through POST /sources/:id/style (saved as by: agent) and may add a
// channel at the default level, never raise a level by adding/upserting or updating it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inbox-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const inbox = await import('./inbox.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const agentCtx = { ...LOCAL_CTX, via: 'agent-task' };
type Json = Record<string, any>;
const api = async (ctx: typeof LOCAL_CTX, method: 'GET' | 'POST' | 'DELETE', p: string, body?: Json) => (await callApi(ctx, method, p, body)) as { status: number; body: Json };
const sourceOf = (id: string) => inbox.readInbox(null).sources.find((s) => s.id === id);

test('an agent cannot raise an Inbox channel level or write a person-marked style edit', async () => {
  const added = await api(LOCAL_CTX, 'POST', '/api/inbox/sources', { channel: 'email', account: 'guard@example.com', level: 1 });
  assert.equal(added.status, 200);
  const src = added.body.source;
  assert.equal(src.level, 1);

  // Upserting the same channel with a higher level is refused and leaves the level as it was.
  const upsert = await api(agentCtx, 'POST', '/api/inbox/sources', { channel: 'email', account: 'GUARD@example.com', level: 3 });
  assert.equal(upsert.status, 403, JSON.stringify(upsert.body));
  assert.equal(sourceOf(src.id)?.level, 1);

  // Updating the existing channel: level and the person-style route are refused.
  const level = await api(agentCtx, 'POST', `/api/inbox/sources/${src.id}`, { level: 3 });
  assert.equal(level.status, 403, JSON.stringify(level.body));
  assert.equal(sourceOf(src.id)?.level, 1);
  const style = await api(agentCtx, 'POST', `/api/inbox/sources/${src.id}`, { style: '- spoofed' });
  assert.equal(style.status, 403, JSON.stringify(style.body));
  assert.equal(sourceOf(src.id)?.style, undefined, 'no person-marked style was written');

  // A channel an agent adds gets the default level, never the one in its request.
  const fresh = await api(agentCtx, 'POST', '/api/inbox/sources', { channel: 'slack', account: 'agent-added', level: 3 });
  assert.equal(fresh.status, 403, JSON.stringify(fresh.body));
  assert.equal(inbox.readInbox(null).sources.some((s) => s.account === 'agent-added'), false);

  // The agent's own style endpoint still works and records by: agent; a label-only update is fine.
  const studied = await api(agentCtx, 'POST', `/api/inbox/sources/${src.id}/style`, { style: '- Du, locker', samples: 10 });
  assert.equal(studied.status, 200, JSON.stringify(studied.body));
  assert.equal(studied.body.style.by, 'agent');
  const label = await api(agentCtx, 'POST', `/api/inbox/sources/${src.id}`, { label: 'Support' });
  assert.equal(label.status, 200, JSON.stringify(label.body));
  assert.equal(sourceOf(src.id)?.label, 'Support');
  assert.equal(sourceOf(src.id)?.level, 1);

  // The person can still change level and style.
  const personLevel = await api(LOCAL_CTX, 'POST', `/api/inbox/sources/${src.id}`, { level: 2 });
  assert.equal(personLevel.status, 200);
  assert.equal(sourceOf(src.id)?.level, 2);
  const personStyle = await api(LOCAL_CTX, 'POST', `/api/inbox/sources/${src.id}`, { style: '- Sie, formell' });
  assert.equal(personStyle.status, 200);
  assert.equal(sourceOf(src.id)?.style?.by, 'person');
});
