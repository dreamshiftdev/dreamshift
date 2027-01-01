// Side chats (web/sidechats.ts): a task holds more chats as tabs. The agent opens one with open_side_chat, the person
// with N; archiving the main task makes one of them the main task, and only Undo of it puts that one back. Merge and Back
// to Bots put them away with their main task (`putAway`), and leaving Archive brings those back.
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
const { fireReminders } = await import('./runner.ts');
const { archiveSideChats } = await import('./routes/tasks.ts');
const { getSettings, saveSettings } = await import('./settings.ts');

const newTask = () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  return t;
};
const sides = (id: string) => store.listTasks().filter((t) => t.sideOf === id);
const side = async (main: string, title?: string) =>
  ((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main}/side`, title ? { title } : {})).body as { newTaskId: string }).newTaskId;
/** A main chat put away with its side chats, as Merge does it (and as Archive did before it promoted one). */
const putAway = (id: string) => {
  store.updateTask(id, { status: 'archived', pending: null, remindAt: null });
  archiveSideChats(store.getTask(id)!);
};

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

test('a side chat of a chat on Automatic is on Automatic too, in the same mode', async () => {
  const main = newTask();
  store.updateTask(main.id, { route: { pick: 'sonnet', mode: 'quality' } });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  // The mode, and a pick of its own.
  assert.deepEqual(store.getTask((r.body as { newTaskId: string }).newTaskId)!.route, { pick: 'pending', mode: 'quality' });
});

test('a side chat keeps the reasoning and the context window picked for its chat', async () => {
  const main = newTask();
  const picked = { traits: { effort: 'max' }, contextWindow: 1_000_000 };
  store.updateTask(main.id, picked);
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const { traits, contextWindow } = store.getTask((r.body as { newTaskId: string }).newTaskId)!;
  assert.deepEqual({ traits, contextWindow }, picked);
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

test('archive makes the oldest open side chat the main chat, with the others as its side chats', async () => {
  const main = newTask();
  const a = await side(main.id, 'first');
  const b = await side(main.id, 'second');
  const closed = await side(main.id, 'closed before');
  store.updateTask(closed, { status: 'archived' });
  store.updateTask(a, { status: 'working', pending: null });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.deepEqual(r.body, { ok: true, promoted: { id: a, title: 'first' } });
  assert.equal(store.getTask(main.id)!.status, 'archived');
  // It is not stopped: its work goes on.
  assert.deepEqual([store.getTask(a)!.sideOf, store.getTask(a)!.status], [null, 'working']);
  assert.deepEqual([store.getTask(b)!.sideOf, store.getTask(b)!.status], [a, 'input']);
  assert.deepEqual([store.getTask(closed)!.sideOf, store.getTask(closed)!.status], [main.id, 'archived']);
});

test('archive of a main chat with only closed side chats promotes none', async () => {
  const main = newTask();
  const closed = await side(main.id);
  store.updateTask(closed, { status: 'archived' });
  assert.deepEqual((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {})).body, { ok: true });
  assert.equal(store.getTask(closed)!.sideOf, main.id);
});

test('undo of that archive puts the promoted chat and its side chats back, also one opened or closed since', async () => {
  const main = newTask();
  const a = await side(main.id, 'first');
  const b = await side(main.id, 'second');
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  const c = await side(a, 'opened since');
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${b}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' });
  assert.deepEqual([a, b, c].map((id) => store.getTask(id)!.sideOf), [main.id, main.id, main.id]);
  assert.deepEqual([a, b, c].map((id) => store.getTask(id)!.status), ['input', 'archived', 'input']);
  assert.equal(store.getTask(main.id)!.undo?.promoted, undefined);
});

test('unarchive brings the old main chat back alone, and a later undo does not take the promoted chat', async () => {
  const main = newTask();
  const a = await side(main.id, 'first');
  const b = await side(main.id, 'second');
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/unarchive`, {});
  assert.equal(store.getTask(main.id)!.status, 'input');
  assert.deepEqual([store.getTask(a)!.sideOf, store.getTask(b)!.sideOf], [null, a]);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' });
  assert.equal(store.getTask(a)!.sideOf, null);
});

test('two archives in a row: undo in order puts both back; undo of the first alone leaves the rest', async () => {
  const chain = async () => {
    const main = newTask();
    const a = await side(main.id, 'first');
    const b = await side(main.id, 'second');
    await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
    await callApi(LOCAL_CTX, 'POST', `/api/tasks/${a}/archive`, {});
    assert.deepEqual([store.getTask(a)!.status, store.getTask(b)!.sideOf], ['archived', null]);
    return { main: main.id, a, b };
  };
  const undo = (id: string) => callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/restore`, { status: 'input' });
  const x = await chain();
  await undo(x.a);
  await undo(x.main);
  assert.deepEqual([store.getTask(x.a)!.sideOf, store.getTask(x.b)!.sideOf], [x.main, x.main]);
  const y = await chain();
  await undo(y.main);
  assert.deepEqual([store.getTask(y.main)!.status, store.getTask(y.a)!.status, store.getTask(y.b)!.sideOf], ['input', 'archived', null]);
});

test('undo leaves a promoted chat that was moved under another chat or deleted since', async () => {
  const other = newTask();
  const main = newTask();
  const a = await side(main.id);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  store.updateTask(a, { sideOf: other.id });
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' })).status, 200);
  assert.equal(store.getTask(a)!.sideOf, other.id);
  const gone = await side(main.id);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  store.deleteTask(gone);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' })).status, 200);
});

test("the promoted chat shows in the old main chat's project; undo takes it out again", async () => {
  const main = newTask();
  const a = await side(main.id);
  const { sidebar } = getSettings();
  saveSettings({ sidebar: { ...sidebar, projects: [...sidebar.projects, { id: 'p1', name: 'P' } as never], taskProjects: { ...sidebar.taskProjects, [main.id]: 'p1' } } });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/archive`, {});
  assert.equal(getSettings().sidebar.taskProjects[a], 'p1');
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' });
  assert.deepEqual([getSettings().sidebar.taskProjects[a], getSettings().sidebar.taskProjects[main.id]], [undefined, 'p1']);
});

test('side chats put away with their main task come back with it; one closed before does not', async () => {
  const main = newTask();
  const kept = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'kept' });
  const keptId = (kept.body as { newTaskId: string }).newTaskId;
  const until = Date.now() + 3_600_000;
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${keptId}/remind`, { until, title: 'kept' })).status, 200);
  const early = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'closed before' });
  const earlyId = (early.body as { newTaskId: string }).newTaskId;
  store.updateTask(earlyId, { status: 'archived' });
  store.updateTask(earlyId, { archivedAt: Date.now() - 60_000 });
  putAway(main.id);
  assert.ok(sides(main.id).every((t) => t.status === 'archived'));
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/unarchive`, {});
  assert.deepEqual(sides(main.id).filter((t) => t.status !== 'archived').map((t) => t.title), ['kept']);
  assert.equal(store.getTask(keptId)?.remindAt, until);
});

test('undo (restore) brings side chats put away with their main task back too', async () => {
  const main = newTask();
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 's' });
  putAway(main.id);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' });
  assert.equal(sides(main.id)[0].status, 'input');
});

test('a side chat at work when its main chat was archived comes back Stopped, with Resume', async () => {
  const main = newTask();
  const side = store.createTask({ prompt: 's', cwd: dir, model: 'opus', sideOf: main.id });
  assert.equal(side.status, 'working');
  putAway(main.id);
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' });
  assert.deepEqual([store.getTask(side.id)!.status, store.getTask(side.id)!.pending], ['input', 'stopped']);
});

test('undo restores a side chat reminder and delivers its follow-up once', async (t) => {
  const main = newTask();
  const opened = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const id = (opened.body as { newTaskId: string }).newTaskId;
  const until = Date.now() + 3_600_000;
  const followUp = { reply: 'Check the deployment', askId: 'ask-42', by: 'bob' };
  store.updateTask(id, { remindAt: until, remindThen: followUp });

  putAway(main.id);
  assert.equal(store.getTask(id)?.remindAt, null);
  assert.equal(store.getTask(id)?.remindThen, undefined);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input', pending: 'done' })).status, 200);
  assert.equal(store.getTask(id)?.remindAt, until);
  assert.deepEqual(store.getTask(id)?.remindThen, followUp);

  const deliver = t.mock.fn<typeof import('./runner.ts').send>(async () => undefined);
  fireReminders(until, deliver);
  fireReminders(until, deliver);
  assert.deepEqual(deliver.mock.calls.filter((c) => c.arguments[0] === id).map((c) => c.arguments[1]), [
    '[The reminder bob set on this chat is due.]\nCheck the deployment',
  ]);
});

test('undo leaves a side chat follow-up canceled if it came due in Archive', async (t) => {
  const main = newTask();
  const opened = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, {});
  const id = (opened.body as { newTaskId: string }).newTaskId;
  const until = Date.now() + 3_600_000;
  store.updateTask(id, { remindAt: until, remindThen: { reply: 'Check the deployment' } });
  putAway(main.id);

  t.mock.method(Date, 'now', () => until + 1);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/restore`, { status: 'input' })).status, 200);
  assert.equal(store.getTask(id)?.status, 'input');
  assert.equal(store.getTask(id)?.remindAt, null);
  assert.equal(store.getTask(id)?.remindThen, undefined);
});

test('a reply that reopens an archived main task brings its side chats back, not the one closed before', async () => {
  const main = newTask();
  const kept = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'kept' });
  const keptId = (kept.body as { newTaskId: string }).newTaskId;
  store.updateTask(keptId, { remindAt: Date.now() + 3_600_000, remindThen: { reply: 'Check the deployment' } });
  const early = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: 'closed before' });
  const earlyId = (early.body as { newTaskId: string }).newTaskId;
  store.updateTask(earlyId, { status: 'archived' });
  store.updateTask(earlyId, { archivedAt: Date.now() - 60_000 });
  putAway(main.id);
  assert.ok(sides(main.id).every((t) => t.status === 'archived'));
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/reply`, { text: 'one more thing' });
  assert.equal(r.status, 200);
  assert.notEqual(store.getTask(main.id)!.status, 'archived');
  assert.deepEqual(sides(main.id).filter((t) => t.status !== 'archived').map((t) => t.title), ['kept']);
  assert.equal(store.getTask(keptId)?.remindAt, null);
  // Archiving the main task again takes the returned side chat along once more.
  putAway(main.id);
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

test('a side chat title cut at 90 never keeps half an emoji', async () => {
  const main = newTask();
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${main.id}/side`, { title: `${'a'.repeat(89)}😀 and more` });
  const title = store.getTask((r.body as { newTaskId: string }).newTaskId)!.title;
  assert.equal(title, 'a'.repeat(89));
  assert.ok(title.isWellFormed());
});
