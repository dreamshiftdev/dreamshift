// GET /api/auth-events?all=1: an admin person may see every person's sign-in log for diagnosis, but an admin's task
// agent (actor agent or via) must not get the cross-person view. It is a person-only admin click.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-authevents-route-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];

const person = (id: string, name: string, admin: boolean) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));

const { callApi } = await import('./tools.ts');
const { recordAuthEvent } = await import('./authevents.ts');

recordAuthEvent({ provider: 'claude', account: 'ann-account', person: 'ann', kind: 'signed_in', detail: { how: 'browser' } });
recordAuthEvent({ provider: 'claude', account: 'bob-account', person: 'bob', kind: 'signed_in', detail: { how: 'browser' } });

const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const bob: Parameters<typeof callApi>[0] = { person: 'bob', actor: { kind: 'person', person: 'bob' } };
const accounts = (r: { status: number; body: unknown }) => ((r.body as { events?: { account: string }[] }).events ?? []).map((e) => e.account);

test('an admin agent cannot use ?all=1 to read every person\'s sign-in log', async () => {
  const admin = await callApi(ann, 'GET', '/api/auth-events?all=1');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  assert.deepEqual(accounts(admin).sort(), ['ann-account', 'bob-account'], 'an admin person still sees everyone');

  const agentAll = await callApi(annAgent, 'GET', '/api/auth-events?all=1');
  assert.equal(agentAll.status, 403, 'an agent asking for all people is refused');
  assert.equal(JSON.stringify(agentAll.body).includes('bob-account'), false, 'no other person\'s account leaks');

  const viaAll = await callApi({ ...ann, via: 't1' }, 'GET', '/api/auth-events?all=1');
  assert.equal(viaAll.status, 403, 'an agent calling via a task is refused too');

  const agentOwn = await callApi(annAgent, 'GET', '/api/auth-events');
  assert.equal(agentOwn.status, 200, JSON.stringify(agentOwn.body));
  assert.deepEqual(accounts(agentOwn), ['ann-account'], 'without all=1 an agent gets only its person\'s rows');

  const bobAll = await callApi(bob, 'GET', '/api/auth-events?all=1');
  assert.equal(bobAll.status, 200);
  assert.deepEqual(accounts(bobAll), ['bob-account'], 'a non-admin person still gets only their own rows');
});
