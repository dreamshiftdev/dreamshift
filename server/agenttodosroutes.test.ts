// agentTodos: off is per person and covers every to-do of that person, also when another person's agent reaches it
// through /api/todos (addressed to them, or a shared group's to-do) or through a done card's to-do on the agent's own
// task whose linked issue was assigned to the protected person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agenttodos-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];

const person = (id: string, name: string) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const store = await import('./store.ts');
const issues = await import('./issues.ts');
const { callApi } = await import('./tools.ts');
const { saveSettings, getSettings } = await import('./settings.ts');

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const bobTask = store.createTask({ prompt: 'bob work', cwd: dir, model: 'opus', owner: 'bob' });
const bobAgent: Parameters<typeof callApi>[0] = { person: 'bob', actor: { kind: 'agent', taskId: bobTask.id, person: 'bob' }, via: bobTask.id };
const body = (r: { body: unknown }) => r.body as Record<string, unknown>;

test('agentTodos off stops another person\'s agent on /api/todos and on the linked card to-do', async () => {
  const prevAnn = getSettings('ann').agentTodos;
  saveSettings({ agentTodos: 'off' }, 'ann');
  try {
    const group = issues.addGroup('ann', { name: 'Shared chores' });
    assert.equal(group.shared, true);
    const annTodo = issues.addIssue(ann, { title: 'Call the bank', group: group.id, assignee: 'ann' });

    // New to-do addressed to Ann: her setting refuses it.
    const added = await callApi(bobAgent, 'POST', '/api/todos', { text: 'Call Ann', assignee: 'ann' });
    assert.equal(added.status, 403, JSON.stringify(added.body));
    assert.equal(issues.listIssues('ann').issues.some((i) => i.text === 'Call Ann'), false, 'nothing created for Ann');

    // Editing and deleting Ann's to-do through the shared group: refused too.
    const edited = await callApi(bobAgent, 'POST', `/api/todos/${annTodo.id}`, { status: 'done' });
    assert.equal(edited.status, 403, JSON.stringify(edited.body));
    assert.equal(issues.findIssue('ann', annTodo.id)?.status, 'todo', 'Ann\'s to-do is unchanged');
    const deleted = await callApi(bobAgent, 'DELETE', `/api/todos/${annTodo.id}`);
    assert.equal(deleted.status, 403, JSON.stringify(deleted.body));
    assert.ok(issues.findIssue('ann', annTodo.id), 'Ann\'s to-do still exists');

    // Bob's own to-do is still editable by his agent (control).
    const own = issues.addIssue(bob, { title: 'Bob\'s own', assignee: 'bob' });
    assert.equal((await callApi(bobAgent, 'POST', `/api/todos/${own.id}`, { status: 'done' })).status, 200);

    // A done card's to-do on Bob's task linked to an issue assigned to Ann: her setting refuses the tick.
    store.addEvent(bobTask.id, { kind: 'done', summary: 'Done.', links: [], todos: [{ text: 'Ann reviews the card' }] });
    issues.syncCardTodos(bobTask.id);
    const cardIssue = issues.issueOfCard(bobTask.id, 0)!;
    issues.updateIssue(bob, cardIssue.id, { assignee: 'ann' });
    const cardEdit = await callApi(bobAgent, 'POST', `/api/tasks/${bobTask.id}/todo`, { index: 0, done: true });
    assert.equal(cardEdit.status, 403, JSON.stringify(body(cardEdit)));
    const remaining = store.getEvents(bobTask.id).filter((e) => e.kind === 'done').at(-1) as { todos?: { done?: boolean }[] } | undefined;
    assert.notEqual(remaining?.todos?.[0]?.done, true, 'the card to-do stays open');
  } finally {
    saveSettings({ agentTodos: prevAnn }, 'ann');
  }
});
