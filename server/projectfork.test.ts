// A chat started from another one stays in that chat's project, in the sidebar of the chat's owner: a fork
// (POST /api/tasks/:id/fork), a split from the agent's card, a "new" next step and the follow-up chat of a reminder on a
// scheduled chat. Else its agent would lose the project's instructions, chats and files (projectcontext.ts). No Claude
// Code runs: every turn ends at once with an error.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-project-fork-'));
process.env.TASKDESK_DATA = data;
process.env.HOME = data;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(data, 'no-claude');
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice')] }));
const { addEvent, createTask, getEvents, getTask, updateTask } = await import('./store.ts');
const { getSettings, saveSettings } = await import('./settings.ts');
const { projectInstructions } = await import('./projectcontext.ts');
const { callApi, dreamshiftTools } = await import('./tools.ts');
after(() => fs.rmSync(data, { recursive: true, force: true }));

test('a fork is in its chat\'s project and its agent gets the project\'s instructions', async () => {
  const { id } = createTask({ cwd: data, model: 'opus', prompt: 'Plan', owner: 'alice' });
  const eventId = addEvent(id, { kind: 'user', text: 'Plan', by: 'person', mode: 'continue' }).id;
  saveSettings({ sidebar: { sort: 'folders', projects: [{ id: 'p1', name: 'Launch', instructions: 'Run the targeted tests.' }], taskProjects: { [id]: 'p1' } } }, 'alice');
  const r = await callApi({ person: 'alice', actor: { kind: 'person', person: 'alice' } }, 'POST', `/api/tasks/${id}/fork`, { eventId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const next = getTask((r.body as { newTaskId: string }).newTaskId)!;
  const { sidebar } = getSettings('alice');
  assert.equal(sidebar.taskProjects[next.id], 'p1');
  assert.match(projectInstructions(next, sidebar), /Run the targeted tests\./);
});

const alice = { person: 'alice', actor: { kind: 'person' as const, person: 'alice' } };
/** A chat of alice's in the project "Launch" (with a second project, so the right one must be picked). */
const inProject = (title: string) => {
  const t = createTask({ cwd: data, model: 'opus', prompt: title, title, owner: 'alice' });
  const { sidebar } = getSettings('alice');
  saveSettings({ sidebar: { ...sidebar, projects: [{ id: 'p1', name: 'Launch' }, { id: 'p2', name: 'Other' }], taskProjects: { ...sidebar.taskProjects, [t.id]: 'p1' } } }, 'alice');
  return t;
};
const tool = (taskId: string, name: string) => dreamshiftTools(taskId, () => ({ ask: null, done: null }) as never).find((x) => x.name === name)!;
const projectOfChat = (id: string) => getSettings('alice').sidebar.taskProjects[id];

test('a split, a "new" next step and a reminder\'s follow-up chat stay in their chat\'s project', async () => {
  // Split: the person's click on the agent's card.
  const a = inProject('Website and billing');
  await tool(a.id, 'propose_split').handler({ title: 'Billing export', brief: 'Build the CSV export.', reason: 'Another area.' });
  const card = getEvents(a.id).find((e) => e.kind === 'ask' && 'proposal' in e && !!e.proposal)!;
  const split = await callApi(alice, 'POST', `/api/tasks/${a.id}/reply`, { text: 'split', askId: card.id, mode: 'continue' });
  assert.equal(split.status, 200, JSON.stringify(split.body));
  assert.equal(projectOfChat((split.body as { newTaskId: string }).newTaskId), 'p1', 'the split');

  // A "new" next step on the done card, one and several at once.
  const b = inProject('Release');
  updateTask(b.id, { lastMode: 'wait', status: 'input', pending: 'done' });
  const steps = ['One', 'Two'].map((label) => ({ label, kind: 'new', prompt: `Do ${label}.`, description: 'd' }));
  await tool(b.id, 'report_done').handler({ summary: 'Done', next_steps: steps } as never);
  const next = await callApi(alice, 'POST', `/api/tasks/${b.id}/next`, { indices: [0, 1] });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  for (const id of (next.body as { newTaskIds: string[] }).newTaskIds) assert.equal(projectOfChat(id), 'p1', 'each next step');

  // A reminder with follow-up work on a scheduled chat becomes a chat of its own.
  const c = inProject('Slack watch');
  updateTask(c.id, { workflow: { jobs: [{ id: 'j1', cron: '7 * * * *', prompt: 'watch', nextRunAt: Date.now() + 3600_000 }] } });
  const remind = await callApi(alice, 'POST', `/api/tasks/${c.id}/remind`, { until: Date.now() + 7200_000, reply: 'Check the porting' });
  assert.equal(remind.status, 200, JSON.stringify(remind.body));
  assert.equal(projectOfChat((remind.body as { newTaskId: string }).newTaskId), 'p1', 'the reminder\'s chat');
});

test('a chat outside every project starts its split outside one too', async () => {
  const t = createTask({ cwd: data, model: 'opus', prompt: 'Loose', title: 'Loose', owner: 'alice' });
  await tool(t.id, 'propose_split').handler({ title: 'Part', brief: 'Do the part.', reason: 'Another area.' });
  const card = getEvents(t.id).find((e) => e.kind === 'ask' && 'proposal' in e && !!e.proposal)!;
  const r = await callApi(alice, 'POST', `/api/tasks/${t.id}/reply`, { text: 'split', askId: card.id, mode: 'continue' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(projectOfChat((r.body as { newTaskId: string }).newTaskId), undefined);
});
