// A reminder with follow-up work on a workflow chat becomes a child task. Clicking/retrying the same relative
// reminder ('+2h') computes a slightly different millisecond time each request; it must reuse the waiting split task,
// never create duplicate follow-up chats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-remind-dup-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// The temp folder stays (the store may still write into it at exit), as in the other store tests.

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const workflowTask = (title: string) => {
  const t = store.createTask({ prompt: 'Runs', cwd: dir, model: 'opus', title });
  store.updateTask(t.id, { workflow: { jobs: [{ id: 'j1', cron: '7 * * * *', prompt: 'run', nextRunAt: Date.now() + 3_600_000 }] } });
  return store.getTask(t.id)!;
};
const children = (id: string) => store.listTasks().filter((x) => x.parentTaskId === id);

test('repeating the same relative reminder on a workflow chat reuses the waiting split task', async () => {
  const w = workflowTask('Runs sequential');
  const first = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${w.id}/remind`, { at: '+2h', reply: 'Check the answer' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  // allow: relative reminders read Date.now() per request; a few ms apart is the duplicate scenario being tested.
  await new Promise((r) => setTimeout(r, 5));
  const again = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${w.id}/remind`, { at: '+2h', reply: 'Check the answer' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((again.body as { newTaskId?: string }).newTaskId, (first.body as { newTaskId?: string }).newTaskId, 'same split task');
  assert.equal(children(w.id).length, 1, 'one follow-up child, not two');
});

test('two nearly simultaneous relative reminder requests create one split task', async () => {
  const w = workflowTask('Runs concurrent');
  const ask = () => callApi(LOCAL_CTX, 'POST', `/api/tasks/${w.id}/remind`, { at: '+2h', reply: 'Send the reminder' });
  const [a, b] = await Promise.all([ask(), ask()]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal((a.body as { newTaskId?: string }).newTaskId, (b.body as { newTaskId?: string }).newTaskId, 'both answers name the same child');
  assert.equal(children(w.id).length, 1, 'only one child task was created');
});
