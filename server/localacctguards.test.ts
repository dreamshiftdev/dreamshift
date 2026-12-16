// Single-computer Claude account routes: adding/signing in/removing/installing are the person's own clicks. Agents,
// including a local single-user agent with `via`, get 403 and change no token/index file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localacctguards-'));
const data = path.join(root, 'data');
const home = path.join(root, 'home');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(home, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = home;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(root, 'no-claude');
process.env.TASKDESK_KIT_HOME = path.join(root, 'kithome');
process.env.TASKDESK_KIT_SECRETS = 'file';
delete process.env.TASKDESK_MODE;
const idx = { active: 'alex@example.com', accounts: [{ email: 'alex@example.com', plan: 'Max', addedAt: 1 }] };
const file = path.join(data, 'claude-tokens.json');
fs.writeFileSync(file, JSON.stringify(idx));
const original = fs.readFileSync(file, 'utf8');

const { callApi } = await import('./tools.ts');

test('agents cannot add, sign in to, install or delete single-computer Claude accounts', async () => {
  const agents = [
    { person: null, actor: { kind: 'system' as const }, via: 'task-1234' },
    { person: null, actor: { kind: 'agent' as const, taskId: 'task-1234', person: 'ann' } },
  ];
  for (const ctx of agents) {
    const calls: [string, Record<string, unknown>][] = [
      ['/api/accounts/add', { email: 'new@example.com' }],
      ['/api/accounts/add/flow-1', {}],
      ['/api/accounts/add/flow-1/code', { code: 'abc' }],
      ['/api/accounts/add/flow-1/cancel', {}],
      ['/api/accounts/alex%40example.com/delete', {}],
      ['/api/accounts/install-claude', {}],
      ['/api/accounts/login', { email: 'alex@example.com' }],
    ];
    for (const [p, body] of calls) {
      const r = await callApi(ctx as never, 'POST', p, body);
      assert.equal(r.status, 403, `${p}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(fs.readFileSync(file, 'utf8'), original, 'token index unchanged');
  }
  // The person still removes an account.
  const person = { person: null, actor: { kind: 'system' as const } };
  const removed = await callApi(person, 'POST', '/api/accounts/alex%40example.com/delete', {});
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).accounts, []);
});
