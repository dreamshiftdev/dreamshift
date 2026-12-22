// An automatic bug-report offer with text is refused for another task's agent (reportdraft.test.ts), but the summary
// form had no such check: an agent of one task could put a "Report this error to the Dreamshift team?" card into any
// other chat (and start a report that includes that chat's technical steps if the person clicks Report).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-reportoffersummary-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
delete process.env.TASKDESK_REPORT_URL;

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
type Ask = Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
const agentOf = (taskId: string) => ({ person: null, actor: { kind: 'system' as const }, via: taskId });
const offerCard = (taskId: string) => store.getEvents(taskId).find((e): e is Ask => e.kind === 'ask' && e.proposal?.kind === 'bug');

test('another task\'s agent cannot put a summary bug-report offer card into this task', async () => {
  const target = store.createTask({ prompt: 'target', cwd: dir, model: 'opus' });
  const other = store.createTask({ prompt: 'other', cwd: dir, model: 'opus' });
  const foreign = await callApi(agentOf(other.id), 'POST', '/api/bug-reports/offer', { task: target.id, summary: 'The target chat says the login page loops.' });
  assert.equal(foreign.status, 403, JSON.stringify(foreign.body));
  const card = offerCard(target.id);
  assert.equal(card, undefined, 'no card was put into the other chat');

  const own = await callApi(agentOf(target.id), 'POST', '/api/bug-reports/offer', { task: 'self', summary: 'The target chat says the login page loops.' });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.ok(offerCard(target.id), 'the chat\'s own agent can still offer its report');
});
