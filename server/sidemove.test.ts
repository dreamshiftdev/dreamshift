// Moving a chat under another one as a side chat, and a side chat back to a normal chat (server/sidemove.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sidemove-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { dreamshiftTools, callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings, saveSettings } = await import('./settings.ts');
const { MOVE_WHY } = await import('./sidemove.ts');

const newTask = (title: string, sideOf?: string) => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title, ...(sideOf ? { sideOf } : {}) });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  return t.id;
};
const at = (id: string) => store.getTask(id)!;
const move = (id: string, main: string | null) => callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/side-of`, { main });
const rows = (id: string) => store.getEvents(id).flatMap((e) => (e.kind === 'activity' ? [[e.text, e.ref?.id].filter(Boolean).join(' ')] : []));
const project = (chats: Record<string, string>) => saveSettings({ sidebar: { sort: 'folders', projects: [{ id: 'p', name: 'P' }, { id: 'q', name: 'Q' }], taskProjects: chats } as never }, null);
const projectIn = (id: string) => getSettings(null).sidebar.taskProjects[id];

test('a chat goes under another one: only where it shows changes, both chats say so and both agents hear it', async () => {
  const [main, chat] = [newTask('Main'), newTask('Chat')];
  store.updateTask(chat, { sessionId: 's-1', status: 'working', pending: null, busy: true });
  const before = at(chat);
  const r = await move(chat, main);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, main });
  const t = at(chat);
  assert.equal(t.sideOf, main);
  assert.deepEqual([t.sessionId, t.status, t.busy, t.cwd, t.model, t.title], [before.sessionId, 'working', true, before.cwd, before.model, 'Chat']);
  assert.deepEqual(rows(main), [`Side chat added ${chat}`]);
  assert.deepEqual(rows(chat), [`Made a side chat of ${main}`]);
  assert.match(at(chat).notes!.join(), new RegExp(`now a side chat of the chat “Main” \\(${main}\\)`));
  assert.match(at(main).notes!.join(), new RegExp(`“Chat” \\(${chat}\\) is now a side chat of this chat`));
});

test('its own side chats come along, and a side chat as target stands for its main chat', async () => {
  const [main, chat] = [newTask('Main'), newTask('Chat')];
  const [there, a, b] = [newTask('There', main), newTask('A', chat), newTask('B', chat)];
  store.updateTask(b, { status: 'archived' });
  assert.deepEqual((await move(chat, there)).body, { ok: true, main, along: 2 });
  assert.deepEqual([chat, a, b, there].map((id) => at(id).sideOf), [main, main, main, main]);
  assert.match(at(a).notes!.join(), /now a side chat of the chat “Main”/);
});

test('a side chat becomes a normal chat in the project of its main chat', async () => {
  const main = newTask('Main');
  const side = newTask('Side', main);
  project({ [main]: 'p' });
  assert.deepEqual((await move(side, null)).body, { ok: true, main: null });
  assert.equal(at(side).sideOf, null);
  assert.equal(projectIn(side), 'p');
  assert.deepEqual(rows(side), ['Made a normal chat']);
  assert.deepEqual(rows(main), [`Side chat made a normal chat ${side}`]);
});

test('a chat with a project of its own keeps it, there and back', async () => {
  const [main, chat] = [newTask('Main'), newTask('Chat')];
  project({ [main]: 'p', [chat]: 'q' });
  await move(chat, main);
  await move(chat, null);
  assert.equal(projectIn(chat), 'q');
});

test('an unread note about an earlier move is replaced, so an agent hears only where the chat is now', async () => {
  const [one, two, chat] = [newTask('One'), newTask('Two'), newTask('Chat')];
  await move(chat, one);
  await move(chat, two);
  const notes = at(chat).notes!;
  assert.equal(notes.length, 1);
  assert.match(notes[0], /“Two”/);
  assert.match(at(one).notes!.join(), /no longer a side chat of this chat/);
  assert.deepEqual(rows(one), [`Side chat added ${chat}`, `Side chat moved away ${chat}`]);
});

test('moving a chat where it already is changes and says nothing', async () => {
  const main = newTask('Main');
  const side = newTask('Side', main);
  assert.equal((await move(side, main)).body && ((await move(side, main)).body as { already?: true }).already, true);
  assert.equal(((await move(main, null)).body as { already?: true }).already, true);
  assert.deepEqual([rows(main), rows(side)], [[], []]);
});

test('what stays a chat of its own is refused with the reason, and nothing changes', async () => {
  const main = newTask('Main');
  const cases: [string, Partial<import('./store.ts').Task>][] = [
    ['bot', { bot: { job: 'Releases' } as never }],
    ['scheduled', { workflow: { jobs: [{ id: 'j', cron: '0 9 * * *', prompt: 'x' }] } as never }],
    ['archived', { status: 'archived' }],
    ['special', { incognito: true }],
    ['moving', { ownerOffer: { to: 'bob', taken: true } as never }],
  ];
  for (const [why, patch] of cases) {
    const id = newTask(why);
    store.updateTask(id, patch);
    const r = await move(id, main);
    assert.deepEqual([r.status, (r.body as { error: string }).error], [400, MOVE_WHY[why as keyof typeof MOVE_WHY]]);
    assert.ok(!at(id).sideOf);
  }
  const side = newTask('Side', main);
  assert.equal((await move(main, side)).status, 400, 'never under its own side chat');
  assert.equal((await move(main, 'gone')).status, 404);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${side}/side-of`, {})).status, 400, 'no main is no move');
  assert.equal(at(side).sideOf, main);
});

test('the agent moves its own chat or another one of its person when asked', async () => {
  const [main, chat] = [newTask('Main'), newTask('Chat')];
  const tool = (id: string) => dreamshiftTools(id, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'move_side_chat')!;
  const say = async (id: string, args: object) => {
    const r = await tool(id).handler(args as never);
    return [r.isError === true, (r.content[0] as { text: string }).text] as const;
  };
  assert.deepEqual(await say(chat, { under: main }), [false, `“Chat” (${chat}) is now a side chat of “Main” (${main}).`]);
  assert.deepEqual(await say(main, { taskId: chat }), [false, `“Chat” (${chat}) is now a normal chat of its own.`]);
  assert.deepEqual(await say(main, { taskId: chat, under: 'self' }), [false, `“Chat” (${chat}) is now a side chat of “Main” (${main}).`]);
  assert.equal(at(chat).sideOf, main);
  assert.ok(rows(chat).includes(`Made a side chat by the agent of ${main}`), rows(chat).join(' | '));
  assert.deepEqual(rows(main).slice(-2), [`Side chat made a normal chat ${chat}`, `Side chat added ${chat}`], 'in its own chat the row links the moved chat');
  assert.equal((await say(chat, { under: '../x' }))[0], true);
});

test('the collapsed activity row says a move is a move, not a split', async () => {
  const { infoSummary } = await import('../shared/items/infosummary.ts');
  for (const text of ['Made a side chat of', 'Made a side chat', 'Made a normal chat', 'Side chat added', 'Side chat moved away', 'Side chat made a normal chat'])
    assert.equal(infoSummary('activity', text, { act: 'split' }), 'Chat moved', text);
  for (const text of ['Side chat opened', 'Split off from', 'Split off']) assert.equal(infoSummary('activity', text, { act: 'split' }), 'Chat split', text);
});
