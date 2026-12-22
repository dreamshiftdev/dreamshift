// Shared server: adding or signing in a Claude account starts an OAuth/setup-token flow and can cancel the person's
// running one or replace a token. The person's own click only, never a task agent's (as for provider sign-ins).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mp-account-add-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
const person = { id: 'bob', name: 'Bob', logins: ['bob@example.com'], linuxUser: 'td-bob', admin: false, git: { name: 'Bob', email: 'bob@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.mkdirSync(path.join(dir, 'home', 'td-bob'), { recursive: true });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { callApi } = await import('./tools.ts');

test('a shared-server agent cannot start, read or cancel a Claude account sign-in; the person can', async () => {
  const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
  const agent = { person: 'bob', actor: { kind: 'agent' as const, taskId: 't1', person: 'bob' }, via: 't1' };
  assert.equal((await callApi(agent, 'POST', '/api/accounts/add', { email: 'agent-flow@example.com', connectors: true })).status, 403);
  const flow = await callApi(bob, 'POST', '/api/accounts/add', { email: 'person-flow@example.com', connectors: true });
  assert.equal(flow.status, 200);
  const id = (flow.body as { id: string }).id;
  assert.equal((await callApi(agent, 'POST', `/api/accounts/add/${id}`, {})).status, 403);
  assert.equal((await callApi(agent, 'POST', `/api/accounts/add/${id}/code`, { code: 'bad#code' })).status, 403);
  assert.equal((await callApi(agent, 'POST', `/api/accounts/add/${id}/cancel`, {})).status, 403);
  assert.equal((await callApi(bob, 'POST', `/api/accounts/add/${id}`, {})).status, 200, 'the agent did not cancel the flow');
  assert.equal((await callApi(bob, 'POST', `/api/accounts/add/${id}/cancel`, {})).status, 200);
});
