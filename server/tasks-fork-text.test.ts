// Forking a chat (routes/tasks.ts action fork): the "Forked from ... before ..." status keeps a long first line whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fork-text-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { callApi } = await import('./tools.ts');

test('fork keeps a long first message line whole at 80 characters in its status', async () => {
  const task = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const head = 'x'.repeat(79);
  const ev = store.addEvent(task.id, { kind: 'user', text: `${head}\u{1F600}tail\nsecond line`, by: 'person', mode: 'continue' });
  const res = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${task.id}/fork`, { eventId: ev.id });
  assert.equal(res.status, 200);
  const next = store.getTask((res.body as { newTaskId: string }).newTaskId);
  const status = store.getEvents(next!.id).find((e) => e.kind === 'status');
  assert.ok(status && status.kind === 'status');
  assert.match(status.text, new RegExp(`before \u201c${head}\u201d\\.`));
  assert.doesNotMatch(status.text, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
});
