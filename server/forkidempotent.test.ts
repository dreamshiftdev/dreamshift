// Forking a chat: the app sends the new task's id, so a retried/lost-answer fork request with the same id must return
// that same fork, never create a second task with a random id and a duplicated history; an id of another chat is 409.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-id-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// The temp folder stays (the store may still write into it at exit), as in the other store tests.

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('a fork request repeated with the same id returns the same fork and copies the history once', async () => {
  const t = store.createTask({ prompt: 'Plan the launch', cwd: dir, model: 'opus', title: 'Launch' });
  store.addEvent(t.id, { kind: 'user', text: 'First message', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'assistant', text: 'Answer before the fork' });
  const at = store.addEvent(t.id, { kind: 'user', text: 'Second message', by: 'person', mode: 'continue' });
  const before = store.listTasks().length;
  const first = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id, id: 'aaaa1111' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal((first.body as { newTaskId: string }).newTaskId, 'aaaa1111');
  const again = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id, id: 'aaaa1111' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((again.body as { newTaskId: string }).newTaskId, 'aaaa1111', 'the same optimistic fork id');
  assert.equal(store.listTasks().length, before + 1, 'no second forked chat');
  assert.equal(store.getEvents('aaaa1111').filter((e) => e.kind === 'assistant' && e.text === 'Answer before the fork').length, 1, 'history copied once');

  const other = store.createTask({ prompt: 'Other chat', cwd: dir, model: 'opus', title: 'Other' });
  const taken = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id, id: other.id });
  assert.equal(taken.status, 409, JSON.stringify(taken.body));
  assert.equal(store.listTasks().length, before + 2, 'no extra fork for a taken id');
});
