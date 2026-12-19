// Moving a scheduled job into another chat or a Bot (POST /api/tasks/:id/move-job, routes/tasks.ts): the job leaves its
// chat, and a paused one stays paused there - it must not run at once on the other account or budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-movejob-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const bots = await import('./bots.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('a paused job moved into a Bot stays paused there, with its failures', async () => {
  const from = store.createTask({ prompt: 'p', cwd: dir, model: 'opus' });
  const into = store.createTask({ prompt: 'b', cwd: dir, model: 'opus' });
  const b = bots.botFrom({ name: 'Taker', job: 'Takes the schedule over.' }, null, into.id);
  if ('error' in b) throw new Error(b.error);
  store.updateTask(into.id, { bot: b });
  const pausedAt = Date.now() - 7200_000;
  store.updateTask(from.id, { workflow: { jobs: [{ id: 'j1', cron: '0 9 * * *', prompt: 'check', nextRunAt: Date.now() - 3600_000, paused: pausedAt, failures: 3 }] } });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${from.id}/move-job`, { jobId: 'j1', to: into.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const moved = store.getTask(into.id)!.workflow!.jobs[0]!;
  assert.equal(moved.paused, pausedAt, 'still paused');
  assert.equal(moved.failures, 3, 'still counted');
  assert.equal(store.getTask(from.id)!.workflow, null, 'it left its chat');
});
