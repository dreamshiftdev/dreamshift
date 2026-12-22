// Single computer: adding, removing or signing in a Claude account deletes a stored token or opens a sign-in terminal.
// An agent's api call must not do any of those; the person's own click still does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localaccount-guard-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MOBILE = '0';
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_KIT_SECRETS = 'file';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
delete process.env.TASKDESK_MODE;

const index = path.join(data, 'claude-tokens.json');
fs.writeFileSync(index, JSON.stringify({ active: 'alex@example.com', accounts: [{ email: 'alex@example.com', plan: 'Max', addedAt: Date.now() }] }));

const { callApi } = await import('./tools.ts');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a local agent cannot delete, sign in or add a Claude account; the person can still delete one', async () => {
  const agent = { person: null, actor: { kind: 'system' as const }, via: 'task-1234' };
  const del = await callApi(agent, 'POST', '/api/accounts/alex%40example.com/delete', {});
  assert.equal(del.status, 403);
  assert.equal(JSON.parse(fs.readFileSync(index, 'utf8')).accounts.length, 1, 'the account is still there');
  assert.equal((await callApi(agent, 'POST', '/api/accounts/login', {})).status, 403);
  assert.equal((await callApi(agent, 'POST', '/api/accounts/add', { email: 'not-an-email' })).status, 403);

  const owner = { person: null, actor: { kind: 'system' as const } };
  const ok = await callApi(owner, 'POST', '/api/accounts/alex%40example.com/delete', {});
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(index, 'utf8')).accounts, []);
});
