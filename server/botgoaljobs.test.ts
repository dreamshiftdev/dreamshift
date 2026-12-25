// An agent never ends the owner's goal check: only the owner stops tracking (changeGoal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-botgoaljobs-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { botFrom } = await import('./bots.ts');
const { trackingJob } = await import('./botgoal.ts');
const { callApi, dreamshiftTools } = await import('./tools.ts');
const { addJob } = await import('./addjob.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
import type { Goal } from './goaltypes.ts';

test("the Bot's unschedule ends its routines and keeps its goal check", async () => {
  const t = store.createTask({ prompt: 'Signups', cwd: dir, model: 'sonnet' });
  const bot = botFrom({ name: 'Signups', job: 'Grow signups' }, null, t.id);
  if ('error' in bot) throw new Error(bot.error);
  const goal: Goal = { id: 'g1', metric: 'Signups', source: 'Stripe', unit: 'signups', target: 100, direction: 'up', readings: [{ at: Date.now(), value: 40 }], tracking: true, remaining: 0, paused: false };
  const routine = { id: 'r1', cron: '0 18 * * *', prompt: 'Evening triage', nextRunAt: Date.now() + 86_400_000 };
  const check = trackingJob(goal, [routine], true, 'UTC');
  if ('error' in check) throw new Error(check.error);
  store.updateTask(t.id, { bot: { ...bot, goal }, workflow: { jobs: [routine, check] } });

  const unschedule = dreamshiftTools(t.id, () => ({ ask: null, done: null }) as never).find((x) => x.name === 'unschedule')!;
  await unschedule.handler({});
  assert.deepEqual(store.getTask(t.id)!.workflow?.jobs.map((j) => j.id), [check.id]);
});

test('no agent ends a goal check through the unschedule route; the owner still can', async () => {
  const { id } = store.createTask({ prompt: 'Signups', cwd: dir, model: 'sonnet' });
  const other = store.createTask({ prompt: 'Tidy up', cwd: dir, model: 'sonnet' });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/bot`, { name: 'Signups', job: 'Grow signups' });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/bot`, { goal: { action: 'propose', metric: 'Signups', source: 'Stripe', unit: 'signups', target: 100, direction: 'up', value: 40, tracking: true } });
  const goal = store.getTask(id)!.bot!.goal!.id;
  const jobs = () => store.getTask(id)!.workflow?.jobs.map((j) => j.id) ?? [];

  for (const [from, taskId] of [[id, 'self'], [other.id, id]]) {
    addJob(id, { cron: '0 18 * * *', prompt: 'Evening report' });
    assert.equal(jobs().length, 2);
    const action = dreamshiftTools(from, () => ({ ask: null, done: null }) as never).find((x) => x.name === 'task_action')!;
    const said = (await action.handler({ taskId, action: 'unschedule' })).content[0].text;
    assert.deepEqual(jobs(), [goal], 'the report ends, the goal check stays');
    assert.match(said, /^200: .*goal checks go on/);
  }
  assert.equal((await callApi({ ...LOCAL_CTX, via: id }, 'POST', `/api/tasks/${id}/unschedule`, { jobId: goal })).status, 403);
  assert.deepEqual(jobs(), [goal]);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/unschedule`, {})).status, 200);
  assert.deepEqual(jobs(), []);
});
