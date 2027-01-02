// /usage in a Claude chat on a shared server (routes/tasks.ts slashData) reads the account registry by task.account id.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-slashusage-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
Object.assign(process.env, { TASKDESK_DATA: data, HOME: dir, TASKDESK_MODE: 'server', TASKDESK_MOBILE: '0', TASKDESK_ACCOUNT_USAGE: 'off', TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'), TASKDESK_CLAUDE: path.join(dir, 'no-claude') });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [{ id: 'alice', name: 'Alice', logins: ['alice@example.com'], linuxUser: 'td-alice', admin: true, git: { name: 'Alice', email: 'alice@example.com' }, gateway: { port: 7400 }, accountOrder: ['team-example-com', 'alice-example-com'], allowAgentWake: 'no' }] }));

const store = await import('./store.ts');
const reg = await import('./serveraccounts.ts');
const { writeToken } = await import('./tokenstore.ts');
const { _resetRegistry } = await import('./accounts.ts');
const { callApi } = await import('./tools.ts');

test('shared server: /usage prints the registry account the chat runs on, not "server token"', async () => {
  const r = reg.loadRegistry();
  const usage = { fiveHour: { pct: 37, resetsAt: Date.now() + 3_600_000 }, sevenDay: null, at: Date.now() };
  r.accounts.push(
    { id: 'alice-example-com', label: 'ALICE', email: 'alice@example.com', plan: 'Max', org: '', owner: 'alice', sharedWith: [], usage },
    { id: 'team-example-com', label: 'TEAM', email: 'team@example.com', plan: 'Pro', org: '', owner: 'company', sharedWith: ['*'] },
  );
  reg.saveRegistry(r);
  _resetRegistry();
  for (const a of r.accounts) writeToken(a.id, `sk-ant-oat01-${'a'.repeat(30)}`);
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'alice' });
  store.updateTask(t.id, { account: 'alice-example-com' });
  const res = await callApi({ person: 'alice', actor: { kind: 'person', person: 'alice' } }, 'POST', `/api/tasks/${t.id}/slash`, { name: '/usage' });
  assert.equal(res.status, 200);
  const text = (store.getEvents(t.id).findLast((e) => e.kind === 'slash') as { text: string }).text;
  assert.match(text, /alice@example\.com · Max/);
  assert.match(text, /37% used/);
});
