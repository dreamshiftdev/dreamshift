// "Let an agent fix it" (POST /api/system/fix) starts the privileged systemFix task in the admin's home with the
// system-fix prompt. It is the admin person's own click, never their task agent's (actor agent or via).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-systemfix-agent-'));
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

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const t = store.createTask({ prompt: 'Free up disk', cwd: dir, model: 'opus', owner: 'ann', title: 'Free up disk' });
store.updateTask(t.id, { systemFix: true });

const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const annVia: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' }, via: 't1' };
const bobAgent: Parameters<typeof callApi>[0] = { person: 'bob', actor: { kind: 'agent', taskId: 't2', person: 'bob' } };

test('an admin agent cannot start or fetch the system-fix task; the admin person still can', async () => {
  for (const [who, c] of [['agent', annAgent], ['via', annVia], ['other agent', bobAgent]] as const) {
    const r = await callApi(c, 'POST', '/api/system/fix', {});
    assert.equal(r.status, 403, `${who}: ${JSON.stringify(r.body)}`);
  }
  const asAdmin = await callApi(ann, 'POST', '/api/system/fix', {});
  assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
  assert.equal((asAdmin.body as { id?: string }).id, t.id, 'the admin click still finds the open system-fix task');
});
