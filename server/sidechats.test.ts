// Side chats (web/sidechats.ts): a task holds more chats as tabs. The agent opens one with open_side_chat, the person
// with N; archive puts them away with their main task and unarchive or undo brings them back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sidechats-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { taskdeskTools, callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { mayRetitle } = await import('./firsttitle.ts');

const newTask = () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  return t;
};
const sides = (id: string) => store.listTasks().filter((t) => t.sideOf === id);

test('the person opens an empty side chat: same folder, it waits for the first message and knows what it is', async () => {
  const main = newTask();
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  assert.equal(r.status, 200);
  const s = store.getTask((r.body as { newTaskId: string }).newTaskId)!;
  assert.equal(s.sideOf, main.id);
  assert.equal(s.cwd, main.cwd);
  assert.equal(s.title, 'Side chat 1');
  assert.equal(s.status, 'input');
  assert.equal(s.pending, null);
  assert.match(s.notes?.[0] ?? '', new RegExp(`side chat of the task .*${main.id}`));
});

test('a side chat of a side chat belongs to the main task', async () => {
  const main = newTask();
  const a = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'A' });
  const b = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${(a.body as { newTaskId: string }).newTaskId}/side`, { title: 'B' });
  assert.equal(store.getTask((b.body as { newTaskId: string }).newTaskId)!.sideOf, main.id);
});

test('the agent tool opens a titled side chat in its own task', async () => {
  const main = newTask();
  const tool = taskdeskTools(main.id, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'open_side_chat')!;
  const r = await tool.handler({ title: 'Phase 5: Test calls' });
  assert.notEqual(r.isError, true);
  assert.deepEqual(sides(main.id).map((t) => t.title), ['Phase 5: Test calls']);
});

test('archive puts the open side chats away with the main task; unarchive brings back only those', async () => {
  const main = newTask();
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'kept' });
  const early = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'closed before' });
  const earlyId = (early.body as { newTaskId: string }).newTaskId;
  store.updateTask(earlyId, { status: 'archived' });
  store.updateTask(earlyId, { archivedAt: Date.now() - 60_000 });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.ok(sides(main.id).every((t) => t.status === 'archived'));
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/unarchive`, {});
  assert.deepEqual(sides(main.id).filter((t) => t.status !== 'archived').map((t) => t.title), ['kept']);
});

test('undo of an archive (restore) brings the side chats back too', async () => {
  const main = newTask();
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 's' });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' });
  assert.equal(sides(main.id)[0].status, 'input');
});

test('first message in an empty side chat adopts prompt and automatic title like a main task', async () => {
  const main = newTask();
  const opened = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const id = (opened.body as { newTaskId: string }).newTaskId;
  assert.equal(store.getTask(id)!.title, 'Side chat 1');

  const r1 = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Fix login redirect on mobile\nMore details below' });
  assert.equal(r1.status, 200);
  const after1 = store.getTask(id)!;
  assert.equal(after1.prompt, 'Fix login redirect on mobile\nMore details below');
  assert.equal(after1.title, 'Fix login redirect on mobile');
  assert.equal(mayRetitle(after1), true);

  // Subsequent messages do not overwrite prompt or title.
  const r2 = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Second message' });
  assert.equal(r2.status, 200);
  const after2 = store.getTask(id)!;
  assert.equal(after2.prompt, 'Fix login redirect on mobile\nMore details below');
  assert.equal(after2.title, 'Fix login redirect on mobile');
});

test('first message in a pre-titled side chat keeps its custom title', async () => {
  const main = newTask();
  const opened = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'Phase 5: Test calls' });
  const id = (opened.body as { newTaskId: string }).newTaskId;

  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Run the regression suite' });
  assert.equal(r.status, 200);
  const after = store.getTask(id)!;
  assert.equal(after.prompt, 'Run the regression suite');
  assert.equal(after.title, 'Phase 5: Test calls');
  assert.equal(mayRetitle(after), false);
});
