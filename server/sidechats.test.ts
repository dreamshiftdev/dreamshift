// Side chats (web/sidechats.ts): a task holds more chats as tabs. The agent opens one with open_side_chat, the person
// with N; archiving the main task makes its oldest open side chat the main task, and only Undo puts it back.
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

test('archive of a main chat makes its oldest open side chat the main chat; the others become its side chats', async () => {
  const main = newTask();
  const a = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'first' })).body as { newTaskId: string };
  const b = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'second' })).body as { newTaskId: string };
  const early = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'closed before' })).body as { newTaskId: string };
  store.updateTask(early.newTaskId, { status: 'archived' });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.equal((r.body as { promoted?: string }).promoted, a.newTaskId);
  assert.equal(store.getTask(main.id)!.status, 'archived');
  const promoted = store.getTask(a.newTaskId)!;
  assert.equal(promoted.sideOf, null);
  assert.equal(promoted.status, 'input');
  assert.equal(store.getTask(main.id)!.promotedSideChatId, a.newTaskId);
  assert.equal(store.getTask(b.newTaskId)!.sideOf, a.newTaskId);
  assert.equal(store.getTask(b.newTaskId)!.status, 'input');
  // The one closed before stays with the old main chat, in Archive.
  assert.equal(store.getTask(early.newTaskId)!.sideOf, main.id);
  assert.equal(store.getTask(early.newTaskId)!.status, 'archived');
});

test('a main chat without open side chats archives as before', async () => {
  const main = newTask();
  const s = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {})).body as { newTaskId: string };
  store.updateTask(s.newTaskId, { status: 'archived' });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.equal((r.body as { promoted?: string }).promoted, undefined);
  assert.equal(store.getTask(s.newTaskId)!.sideOf, main.id);
});

test('unarchive leaves the promoted main chat and its tabs independent', async () => {
  const main = newTask();
  const a = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'first' })).body as { newTaskId: string };
  const b = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'second' })).body as { newTaskId: string };
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  const c = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${a.newTaskId}/side`, { title: 'opened later' })).body as { newTaskId: string };
  assert.equal(store.getTask(c.newTaskId)!.sideOf, a.newTaskId);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/unarchive`, {});
  assert.equal(store.getTask(main.id)!.status, 'input');
  assert.equal(store.getTask(main.id)!.promotedSideChatId, undefined);
  assert.equal(store.getTask(a.newTaskId)!.sideOf, null);
  assert.equal(store.getTask(b.newTaskId)!.sideOf, a.newTaskId);
  assert.equal(store.getTask(c.newTaskId)!.sideOf, a.newTaskId);
  // Undoing a subsequent archive must not undo the original promotion.
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' });
  assert.equal(store.getTask(a.newTaskId)!.sideOf, null);
});

test('undo of an archive (restore) puts the promoted side chat back under the main chat', async () => {
  const main = newTask();
  const a = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 's' })).body as { newTaskId: string };
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.equal(store.getTask(a.newTaskId)!.sideOf, null);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' });
  assert.equal(store.getTask(a.newTaskId)!.sideOf, main.id);
  assert.equal(sides(main.id)[0].status, 'input');
});

test('archiving the promoted main chat promotes its own oldest side chat in turn', async () => {
  const main = newTask();
  const a = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'first' })).body as { newTaskId: string };
  const b = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'second' })).body as { newTaskId: string };
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${a.newTaskId}/archive`, {});
  assert.equal(store.getTask(b.newTaskId)!.sideOf, null);
  assert.equal(store.getTask(a.newTaskId)!.promotedSideChatId, b.newTaskId);
});

test("the promoted chat takes the old main chat's project along", async () => {
  const { getSettings, saveSettings } = await import('./settings.ts');
  const main = newTask();
  const sb = getSettings().sidebar;
  saveSettings({ sidebar: { ...sb, projects: [...sb.projects, { id: 'p1', name: 'P' } as never], taskProjects: { ...sb.taskProjects, [main.id]: 'p1' } } });
  const a = (await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {})).body as { newTaskId: string };
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.equal(getSettings().sidebar.taskProjects[a.newTaskId], 'p1');
});

test('merge still puts the open side chats away with the merged chat', async () => {
  const main = newTask();
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 's' });
  const { archiveSideChats } = await import('./routes/tasks.ts');
  store.updateTask(main.id, { status: 'archived' });
  archiveSideChats(store.getTask(main.id)!);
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
