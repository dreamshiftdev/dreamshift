// GET /api/usage and POST /api/usage/plan: an admin person sees every person's usage and sets plans, but an admin's
// task agent is scoped to its own person and cannot change account plans.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usage-route-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'usage'), { recursive: true });
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_PRICES = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const person = (id: string, admin: boolean) => ({
  id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', true), person('bob', false)] }));
fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify({ accounts: [
  { id: 'bob-account', label: 'BOB_ACCOUNT', email: 'bob-account@example.com', plan: '', org: '', owner: 'bob', sharedWith: [] },
] }));
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
const row = (p: string, task: string) => ({ t: now, p, task, k: 'task', m: 'claude-opus-5-5', i: 1000, o: 1000, cr: 0, cw: 0 });
fs.writeFileSync(path.join(data, 'usage', `${today}.jsonl`), [JSON.stringify(row('ann', 'anntask')), JSON.stringify(row('bob', 'bobtask'))].join('\n') + '\n');

const { callApi } = await import('./tools.ts');
const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const annVia: Parameters<typeof callApi>[0] = { ...ann, via: 't1' };

test('an admin agent gets only its own usage, not every person\'s report', async () => {
  const admin = await callApi(ann, 'GET', '/api/usage?days=7&report=1');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  assert.equal((admin.body as { scope: string }).scope, 'all', 'an admin person still sees everyone');

  for (const [label, who] of [['agent', annAgent], ['via', annVia]] as const) {
    const res = await callApi(who, 'GET', '/api/usage?days=7&report=1');
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal((res.body as { scope: string }).scope, 'mine', `${label} is scoped to its person`);
    assert.equal(JSON.stringify(res.body).includes('bob-account@example.com'), false, `${label} must not see another person's account`);
  }
});

test('an admin agent cannot change another person\'s account plan', async () => {
  assert.equal((await callApi(ann, 'POST', '/api/usage/plan', { account: 'bob-account', plan: null })).status, 200);
  for (const who of [annAgent, annVia]) {
    const r = await callApi(who, 'POST', '/api/usage/plan', { account: 'bob-account', plan: null });
    assert.equal(r.status, 403, JSON.stringify(r.body));
  }
});
