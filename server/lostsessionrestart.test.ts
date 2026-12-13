// recover() after a restart that came between a lost session (SESSION_LOST, too many images) and its retry: the
// task goes on in a new session; its first prompt is not sent again as if the task had never started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-lostrestart-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { until } = await import('./testuntil.ts');
const runner = await import('./runner.ts');

test('a restart while a lost session waited for its retry: the retry runs, the first prompt does not go again', async () => {
  const cwd = fs.mkdtempSync(path.join(dir, 'w-'));
  const t = store.createTask({ prompt: 'ORIGINAL FIRST PROMPT', cwd, model: 'claude-sonnet-4-5' } as Parameters<typeof store.createTask>[0]);
  store.addEvent(t.id, { kind: 'user', text: 'ORIGINAL FIRST PROMPT', by: 'person', mode: 'continue' } as never);
  store.addEvent(t.id, { kind: 'assistant', text: 'Done with step one.' } as never);
  // What settleTurn leaves after SESSION_LOST, with the retry's timer armed only in memory.
  store.updateTask(t.id, { sessionId: null, lastUuid: null, resumeAt: null, lostSession: true, status: 'working', pending: null, busy: false, queue: [] } as never);
  runner.recover();
  const textsOf = () => store.getEvents(t.id).map((e) => ('text' in e ? String(e.text) : ''));
  // The retry's note is the sign that recover picked the task up; wait for it (or time out: the retry did not run).
  await until('the retry after the restart', () => textsOf().some((x) => /service restarted while you were working/.test(x)), 5_000);
  const texts = textsOf();
  runner.stop(t.id);
  assert.equal(texts.filter((x) => x === 'ORIGINAL FIRST PROMPT').length, 1, 'the first prompt went again');
  assert.ok(!texts.some((x) => /restarted before this task started/.test(x)), 'taken for a task that never started');
  assert.ok(texts.some((x) => /service restarted while you were working/.test(x)), 'the retry did not run');
});
