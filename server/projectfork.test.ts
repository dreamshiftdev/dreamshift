// A fork stays in the project of the chat it comes from (POST /api/tasks/:id/fork), on a shared server in the sidebar
// of the chat's owner: else its agent would lose the project's instructions, chats and files (projectcontext.ts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-project-fork-'));
process.env.TASKDESK_DATA = data;
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice'), person('bob')] }));
const { addEvent, createTask, getTask } = await import('./store.ts');
const { getSettings, saveSettings } = await import('./settings.ts');
const { projectInstructions } = await import('./projectcontext.ts');
const { callApi } = await import('./tools.ts');
after(() => fs.rmSync(data, { recursive: true, force: true }));

const chat = (more: { sideOf?: string } = {}) => {
  const { id } = createTask({ cwd: data, model: 'opus', prompt: 'Plan', owner: 'alice', ...more });
  return { id, eventId: addEvent(id, { kind: 'user', text: 'Plan', by: 'person', mode: 'continue' }).id };
};
type Chat = ReturnType<typeof chat>;
const fork = (from: Chat, who: string) => callApi({ person: who, actor: { kind: 'person', person: who } }, 'POST', `/api/tasks/${from.id}/fork`, { eventId: from.eventId });
const forked = async (from: Chat) => {
  const r = await fork(from, 'alice');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return getTask((r.body as { newTaskId: string }).newTaskId)!;
};
const sidebar = () => getSettings('alice').sidebar;

const main = chat();
const side = chat({ sideOf: main.id });
const loose = chat();
const gone = chat();
saveSettings({ sidebar: { sort: 'folders', projects: [{ id: 'p1', name: 'Launch', instructions: 'Run the targeted tests.' }], taskProjects: { [main.id]: 'p1', [gone.id]: 'deleted' } } }, 'alice');

test('a fork is in its chat\'s project and its agent gets the project\'s instructions', async () => {
  const next = await forked(main);
  assert.equal(sidebar().taskProjects[next.id], 'p1');
  assert.match(projectInstructions(next, sidebar()), /Run the targeted tests\./);
  assert.equal(sidebar().taskProjects[main.id], 'p1');
});

test('a fork of a side chat is in the project of the main chat', async () => {
  const next = await forked(side);
  assert.equal(sidebar().taskProjects[next.id], 'p1');
});

test('a fork of a chat in no project, or in one that was deleted, is in none', async () => {
  for (const from of [loose, gone]) {
    const next = await forked(from);
    assert.equal(sidebar().taskProjects[next.id], undefined);
  }
});

test('only the owner forks a chat, and nobody else\'s sidebar changes', async () => {
  const before = sidebar();
  assert.equal((await fork(main, 'bob')).status, 403);
  assert.deepEqual(sidebar(), before);
  assert.deepEqual(getSettings('bob').sidebar.taskProjects, {});
});
