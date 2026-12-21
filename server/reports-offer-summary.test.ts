// Bug report offers (routes/reports.ts POST /api/bug-reports/offer): an orchestrator's long summary stays whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-reports-summary-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { saveSettings } = await import('./settings.ts');
const br = await import('./bugreport.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { callApi } = await import('./tools.ts');

test('POST /api/bug-reports/offer keeps a long summary whole at 500 characters', async () => {
  saveSettings({ bugOffers: true }, null);
  const task = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const head = 's'.repeat(499);
  const res = await callApi(LOCAL_CTX, 'POST', '/api/bug-reports/offer', { task: task.id, summary: `${head}\u{1F600}tail` });
  assert.equal(res.status, 200);
  const card = store.getEvents(task.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'bug');
  if (!card || card.kind !== 'ask' || card.proposal?.kind !== 'bug' || !('report' in card.proposal)) throw new Error('no bug offer card');
  const stored = br.getStored(card.proposal.report);
  assert.equal(stored?.report.summary, head);
});
