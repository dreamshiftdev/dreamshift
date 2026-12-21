// Claude account admin actions in multiplayer (sharing/ownership, usage cap, check, env line retirement, delete) are
// person-only clicks: an admin's task agent (or the owner's agent) must get 403 and change nothing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-accounts-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_') && k !== 'TASKDESK_ACCOUNT_USAGE') delete process.env[k];
const person = (id: string, admin: boolean) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', true), person('bob', false)] }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const reg = await import('./serveraccounts.ts');
const accounts = await import('./accounts.ts');
const { writeToken } = await import('./tokenstore.ts');
const { callApi } = await import('./tools.ts');

reg.saveRegistry({
  accounts: [{ id: 'bob-work', label: 'BOB_WORK', email: 'bob@example.com', plan: '', org: '', owner: 'bob', sharedWith: [], importedFromEnv: true, problem: { reason: 'token revoked', at: 1 } }],
});
accounts._resetRegistry();
writeToken('bob-work', `sk-ant-oat01-${'b'.repeat(30)}`);
const acct = () => accounts.accountByKeyMp('bob-work')!;

const admin = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const adminAgent = { person: 'ann', actor: { kind: 'agent' as const, taskId: 't1', person: 'ann' } };
const bobAgent = { person: 'bob', actor: { kind: 'agent' as const, taskId: 't2', person: 'bob' } };

test('an admin agent (and the owner agent) cannot share, cap, check, retire or delete a Claude account', async () => {
  for (const agent of [adminAgent, bobAgent]) {
    const share = await callApi(agent, 'POST', '/api/accounts/bob-work/sharing', { sharedWith: ['*'] });
    assert.equal(share.status, 403, JSON.stringify(share.body));
    assert.deepEqual(acct().sharedWith, []);
    const cap = await callApi(agent, 'POST', '/api/accounts/bob-work/cap', { fiveHour: 50 });
    assert.equal(cap.status, 403, JSON.stringify(cap.body));
    assert.equal(acct().cap, undefined);
    const check = await callApi(agent, 'POST', '/api/accounts/bob-work/check', {});
    assert.equal(check.status, 403, JSON.stringify(check.body));
    assert.deepEqual(acct().problem, { reason: 'token revoked', at: 1 }, 'the problem was not cleared');
    const retired = await callApi(agent, 'POST', '/api/accounts/bob-work/env-removed', {});
    assert.equal(retired.status, 403, JSON.stringify(retired.body));
    assert.equal(acct().envRetired, undefined);
    const del = await callApi(agent, 'POST', '/api/accounts/bob-work/delete', {});
    assert.equal(del.status, 403, JSON.stringify(del.body));
    assert.ok(accounts.accountByKeyMp('bob-work'), 'account still exists');
  }
  // The person themselves can still set a cap (control).
  const ok = await callApi(admin, 'POST', '/api/accounts/bob-work/cap', { fiveHour: 50 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(acct().cap?.fiveHour, 50);
});
