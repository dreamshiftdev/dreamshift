import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-repair-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
const store = await import('./store.ts');

test('a queued repair respects a manual pause but can still repair a job paused by repeated failures', async () => {
  const { countFailure, startRepairs } = await import('./runner.ts');
  const { loadCare } = await import('./care.ts');
  const { FAIL_PAUSE } = await import('./schedgate.ts');
  for (const reason of ['manual', 'failures', undefined]) {
    const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
    const job = { id: 'watch', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000 };
    store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [job] } });
    for (let i = 0; i < FAIL_PAUSE; i++) countFailure(t.id, job.id, 'Failed: unavailable');
    const state = () => loadCare(null).failures.find((f) => f.task === t.id && f.repair)?.repair?.state;
    assert.equal(state(), 'queued');
    const current = () => store.getTask(t.id)!.workflow!.jobs[0];
    if (reason === 'manual') {
      const { callApi } = await import('./tools.ts');
      const { LOCAL_CTX } = await import('./ctx.ts');
      assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/tasks/' + t.id + '/pause-job', { jobId: job.id })).status, 200);
    } else if (!reason) {
      // Simulate a job saved before pause reasons were recorded.
      store.updateTask(t.id, { workflow: { jobs: [{ ...current(), pauseReason: undefined }] } });
    }
    assert.ok(current().paused);
    assert.equal(current().failures, FAIL_PAUSE);
    const sent: string[] = [];
    startRepairs(Date.now(), async (id) => { sent.push(id); });
    assert.deepEqual(sent, reason === 'failures' ? [t.id] : []);
    assert.equal(state(), reason === 'failures' ? 'started' : 'dropped');
    assert.equal(current().pauseReason, reason);
    store.deleteTask(t.id);
  }
});
