// Undo of Unarchive (POST /restore with status archived) must stop the task's turn first like Archive does; a
// running/working task must not stay active in the background while hidden in Archive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restore-archive-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// The temp folder stays (the store may still write into it at exit), as in the other store tests.

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const stoppedRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity' && e.act === 'stop' && e.text === 'Stopped').length;

test('restoring a working task into Archive stops it first, like Archive does', async () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', title: 'Working chat' });
  store.updateTask(t.id, { status: 'working', busy: true, pending: null });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/restore`, { status: 'archived', pending: null, resume: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(store.getTask(t.id)?.status, 'archived');
  assert.equal(stoppedRows(t.id), 1, 'the turn was stopped before archiving');

  // Restoring a non-archived state does not stop the task (control).
  const u = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', title: 'Unarchived chat' });
  store.updateTask(u.id, { status: 'archived' });
  const back = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${u.id}/restore`, { status: 'working', pending: null, resume: false });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(stoppedRows(u.id), 0, 'restoring to Working does not stop anything');
});
