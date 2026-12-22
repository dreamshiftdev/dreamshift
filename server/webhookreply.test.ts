// An incoming webhook with "May reply to existing tasks" posts only into the webhook person's own tasks: never into
// another person's task on a shared server, even one they may write in (a Bot's team).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhookreply-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { replyTaskFromWebhook, sendAs, startTaskFromWebhook } = await import('./routes/tasks.ts');
const { until } = await import('./testuntil.ts');

test('a webhook reply goes only into the webhook person’s own task', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.updateTask(t.id, { owner: 'ann', status: 'input' });
  const before = store.getEvents(t.id).length;
  const r = replyTaskFromWebhook({ person: 'bob', actor: { kind: 'system' } }, t.id, { prompt: 'hi', webhookName: 'ci' });
  assert.equal(r.status, 403);
  assert.equal(store.getEvents(t.id).length, before, 'nothing posted');
});

test('text of a webhook or another agent is marked as not the person’s own; what they type is not', async () => {
  const me = { person: null, actor: { kind: 'system' } } as const;
  const relayed = async (id: string, text: string) => {
    const find = () => store.getEvents(id).find((e) => e.kind === 'user' && e.text === text);
    await until(`the message "${text}"`, () => !!find());
    return (find() as { relayed?: boolean }).relayed === true;
  };
  const chat = () => {
    const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
    store.updateTask(t.id, { status: 'input' });
    return t.id;
  };
  const [a, b, c] = [chat(), chat(), chat()];
  assert.equal(replyTaskFromWebhook(me, a, { prompt: 'from a webhook', webhookName: 'ci' }).status, 200);
  assert.equal(await relayed(a, 'from a webhook'), true);
  void sendAs({ ...me, via: a }, b, 'from an agent', 'continue');
  assert.equal(await relayed(b, 'from an agent'), true);
  void sendAs(me, c, 'typed', 'continue');
  assert.equal(await relayed(c, 'typed'), false);
  const r = await startTaskFromWebhook(me, { title: 'CI', prompt: 'started by a webhook', cwd: dir, note: 'n', webhookName: 'ci' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await relayed(String(r.body.taskId), 'started by a webhook'), true);
});
