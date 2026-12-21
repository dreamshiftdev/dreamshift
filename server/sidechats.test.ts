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
const { dreamshiftTools, callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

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
  assert.match(s.notes?.[0] ?? '', new RegExp(`side chat of the chat .*${main.id}`));
});

test("a side chat's agent gets the main chat's conversation as context; the side chat starts empty", async () => {
  const main = newTask();
  store.addEvent(main.id, { kind: 'user', text: 'Build the login page with passkeys' } as never);
  store.addEvent(main.id, { kind: 'assistant', text: 'The login page is in web/Login.tsx now.' } as never);
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const id = (r.body as { newTaskId: string }).newTaskId;
  const note = store.getTask(id)!.notes?.[0] ?? '';
  assert.match(note, /The main chat so far/);
  assert.match(note, /Build the login page with passkeys/);
  assert.match(note, /web\/Login\.tsx/);
  assert.match(note, /Do only this side chat's part/);
  assert.equal(store.getEvents(id).filter((e) => e.kind === 'user' || e.kind === 'assistant').length, 0);
});

test('a side chat of a side chat belongs to the main task', async () => {
  const main = newTask();
  const a = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'A' });
  const b = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${(a.body as { newTaskId: string }).newTaskId}/side`, { title: 'B' });
  assert.equal(store.getTask((b.body as { newTaskId: string }).newTaskId)!.sideOf, main.id);
});

test('the agent tool opens a titled side chat in its own task', async () => {
  const main = newTask();
  const tool = dreamshiftTools(main.id, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'open_side_chat')!;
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

test('a reply that reopens an archived main task brings its side chats back, not the one closed before', async () => {
  const main = newTask();
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'kept' });
  const early = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'closed before' });
  const earlyId = (early.body as { newTaskId: string }).newTaskId;
  store.updateTask(earlyId, { status: 'archived' });
  store.updateTask(earlyId, { archivedAt: Date.now() - 60_000 });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.ok(sides(main.id).every((t) => t.status === 'archived'));
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/reply`, { text: 'one more thing' });
  assert.equal(r.status, 200);
  assert.notEqual(store.getTask(main.id)!.status, 'archived');
  assert.deepEqual(sides(main.id).filter((t) => t.status !== 'archived').map((t) => t.title), ['kept']);
  // Archiving the main task again takes the returned side chat along once more.
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.ok(sides(main.id).every((t) => t.status === 'archived'));
});

test("an empty side chat takes its first message's start as its title, like a new task", async () => {
  const main = newTask();
  const opened = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const id = (opened.body as { newTaskId: string }).newTaskId;
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Fix login redirect\nDetails' });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Second message' });
  const t = store.getTask(id)!;
  assert.deepEqual([t.prompt, t.title], ['Fix login redirect\nDetails', 'Fix login redirect']);
});

// Report back: a side chat an agent opened hands its done report to the main chat's agent, which goes on from there.
const { reportToMain, REPORTS_PER_HOUR } = await import('./sidereport.ts');
const { until } = await import('./testuntil.ts');
const agentSide = async (mainId: string, title: string) => {
  const tool = dreamshiftTools(mainId, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'open_side_chat')!;
  await tool.handler({ title });
  return sides(mainId).find((t) => t.title === title)!;
};
const reportsIn = (mainId: string) => store.getEvents(mainId).filter((e) => e.kind === 'user' && /reported done/.test((e as { text?: string }).text ?? ''));

test("a side chat the agent opened reports done to the main chat: its summary reaches the main chat's agent", async () => {
  const main = newTask();
  const side = await agentSide(main.id, 'Phase 2: Fix');
  assert.equal(side.reportBack, true);
  assert.match(side.notes?.[0] ?? '', /Dreamshift hands your summary to it/);
  const outcome = { ask: null, done: null };
  const done = dreamshiftTools(side.id, () => outcome as never).find((t) => t.name === 'report_done')!;
  const r = await done.handler({ summary: 'Phase 2 merged into master-dev.' });
  assert.notEqual(r.isError, true);
  await until('the report in the main chat', () => reportsIn(main.id).length > 0);
  const got = reportsIn(main.id);
  assert.equal(got.length, 1);
  assert.match((got[0] as { text: string }).text, /Phase 2: Fix[\s\S]*not a message from[\s\S]*Phase 2 merged into master-dev\./);
  assert.ok(store.getEvents(main.id).some((e) => e.kind === 'activity' && (e as { act?: string }).act === 'reply'));
});

test('a side chat the person opened stays quiet, and so does one whose main chat is archived', async () => {
  const main = newTask();
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'mine' });
  const mine = (r.body as { newTaskId: string }).newTaskId;
  assert.equal(store.getTask(mine)!.reportBack, undefined);
  assert.equal(reportToMain(mine, 'done'), false);
  const other = newTask();
  const side = await agentSide(other.id, 'later');
  store.updateTask(other.id, { status: 'archived' });
  assert.equal(reportToMain(side.id, 'done'), false);
  assert.equal(reportsIn(main.id).length + reportsIn(other.id).length, 0);
});

test('one side chat reports at most a few times an hour, so two chats never ping-pong for long', async () => {
  const main = newTask();
  const side = await agentSide(main.id, 'busy');
  const t0 = Date.now();
  for (let i = 0; i < REPORTS_PER_HOUR; i++) assert.equal(reportToMain(side.id, `round ${i}`, t0 + i), true);
  assert.equal(reportToMain(side.id, 'one more', t0 + 10), false);
  assert.equal(reportToMain(side.id, 'an hour later', t0 + 3600_001), true);
});
