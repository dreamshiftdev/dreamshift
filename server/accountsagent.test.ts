// A single computer's Claude accounts (routes/accounts.ts): adding, signing in and removing one and installing Claude
// Code are the person's own (docs/AGENTS-SETUP.md), so an agent gets 403 (#4076). The list and a switch stay open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-accountsagent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = path.join(dir, 'home');
delete process.env.TASKDESK_MODE; // a computer, not a server
delete process.env.TASKDESK_KIT_HOME;
process.env.TASKDESK_KIT_SECRETS = 'file'; // never the real Keychain
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const tokens = path.join(data, 'claude-tokens.json');
const saved = { active: null, accounts: [{ email: 'alex@example.com', plan: 'Max', addedAt: 1 }] };
const write = () => fs.writeFileSync(tokens, JSON.stringify(saved));
const read = () => JSON.parse(fs.readFileSync(tokens, 'utf8')) as typeof saved;

const { callApi } = await import('./tools.ts');
const agent = { person: null, actor: { kind: 'system' as const }, via: 'task1234' };
const person = { person: null, actor: { kind: 'system' as const } };

test('an agent cannot remove a Claude account', async () => {
  write();
  const r = await callApi(agent, 'POST', '/api/accounts/alex%40example.com/delete', {});
  assert.equal(r.status, 403);
  assert.deepEqual(read(), saved);
});

test('an agent cannot add an account, sign one in or install Claude Code', async () => {
  for (const p of ['/api/accounts/add', '/api/accounts/add/flow1', '/api/accounts/add/flow1/code', '/api/accounts/add/flow1/cancel', '/api/accounts/install-claude', '/api/accounts/login']) {
    const r = await callApi(agent, 'POST', p, { email: 'alex@example.com', code: 'x' });
    assert.equal(r.status, 403, p);
  }
});

test('the person still removes it; an agent still reads the list and may switch', async () => {
  write();
  assert.notEqual((await callApi(agent, 'GET', '/api/accounts')).status, 403);
  assert.notEqual((await callApi(agent, 'POST', '/api/accounts/switch', { email: 'nobody@example.com' })).status, 403);
  const r = await callApi(person, 'POST', '/api/accounts/alex%40example.com/delete', {});
  assert.equal(r.status, 200);
  assert.deepEqual(read().accounts, []);
});
