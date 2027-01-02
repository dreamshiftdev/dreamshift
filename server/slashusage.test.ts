// /usage (/cost, /stats) in a Claude chat (routes/tasks.ts slashData): on a shared server it reads the multiplayer
// account registry (listAccountsFor) by task.account id or owner's active account, never single-user listAccounts().
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-slashusage-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const person = (id: string, name: string, admin = false, accountOrder: string[] = []) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name, email: `${id}@example.com` },
  gateway: { port: 7400 },
  accountOrder,
  allowAgentWake: 'no',
});
const peopleFile = path.join(data, 'people.json');
const peopleJson = JSON.stringify({
  people: [
    person('alice', 'Alice', true, ['team-example-com', 'alice-example-com']),
    person('bob', 'Bob', false, ['bob-example-com']),
  ],
});
fs.writeFileSync(peopleFile, peopleJson);

const store = await import('./store.ts');
const reg = await import('./serveraccounts.ts');
const tokStore = await import('./tokenstore.ts');
const accounts = await import('./accounts.ts');
const people = await import('./people.ts');
const { callApi } = await import('./tools.ts');

const now = Date.now();
const regData = reg.loadRegistry();
regData.accounts.push(
  {
    id: 'alice-example-com',
    label: 'ALICE_EXAMPLE_COM',
    email: 'alice@example.com',
    plan: 'Max 20x',
    org: '',
    owner: 'alice',
    sharedWith: [],
    usage: {
      fiveHour: { pct: 37, resetsAt: now + 2 * 3_600_000 },
      sevenDay: { pct: 62, resetsAt: now + 3 * 86_400_000 },
      at: now,
    },
  },
  {
    id: 'team-example-com',
    label: 'TEAM_EXAMPLE_COM',
    email: 'team@example.com',
    plan: 'Pro',
    org: '',
    owner: 'company',
    sharedWith: ['*'],
    usage: {
      fiveHour: { pct: 12, resetsAt: now + 2 * 3_600_000 },
      sevenDay: { pct: 25, resetsAt: now + 3 * 86_400_000 },
      at: now,
    },
  },
  {
    id: 'bob-example-com',
    label: 'BOB_EXAMPLE_COM',
    email: 'bob@example.com',
    plan: 'Max',
    org: '',
    owner: 'bob',
    sharedWith: [],
  },
);
regData.removed = ['legacy'];
reg.saveRegistry(regData);
accounts._resetRegistry();
tokStore.writeToken('alice-example-com', `sk-ant-oat01-${'a'.repeat(30)}`);
tokStore.writeToken('team-example-com', `sk-ant-oat01-${'t'.repeat(30)}`);
tokStore.writeToken('bob-example-com', `sk-ant-oat01-${'b'.repeat(30)}`);

const ctxOf = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const lastSlash = (taskId: string) =>
  (store.getEvents(taskId).findLast((e) => e.kind === 'slash') as { text: string } | undefined)?.text ?? '';

test('multiplayer /usage and /cost print the task registry account by id (not active account or server token)', async () => {
  const t = store.createTask({ prompt: 'check status', cwd: dir, model: 'opus', owner: 'alice' });
  // Alice's active account is team-example-com, while this task ran on alice-example-com.
  store.updateTask(t.id, { account: 'alice-example-com' });

  for (const cmd of ['/usage', '/cost']) {
    const res = await callApi(ctxOf('alice'), 'POST', `/api/tasks/${t.id}/slash`, { name: cmd });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const text = lastSlash(t.id);
    assert.match(text, /alice@example\.com · Max 20x/);
    assert.match(text, /37% used/);
    assert.match(text, /62% used/);
    assert.doesNotMatch(text, /server token/);
    assert.doesNotMatch(text, /team@example\.com/);
  }
});

test('multiplayer /usage falls back to the task owner active registry account when task.account is unset', async () => {
  const owned = store.createTask({ prompt: 'before first turn', cwd: dir, model: 'opus', owner: 'alice' });
  const r1 = await callApi(ctxOf('alice'), 'POST', `/api/tasks/${owned.id}/slash`, { name: '/usage' });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const t1 = lastSlash(owned.id);
  assert.match(t1, /team@example\.com · Pro/);
  assert.match(t1, /12% used/);
  assert.match(t1, /25% used/);

  // Account with no usage numbers yet still shows its real email and plan, not "server token".
  const bobs = store.createTask({ prompt: 'bob task', cwd: dir, model: 'opus', owner: 'bob' });
  const r2 = await callApi(ctxOf('bob'), 'POST', `/api/tasks/${bobs.id}/slash`, { name: '/usage' });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  const t2 = lastSlash(bobs.id);
  assert.match(t2, /bob@example\.com · Max/);
  assert.match(t2, /No usage known yet for this account\./);
  assert.doesNotMatch(t2, /server token/);

  // Unowned task on a shared server falls back to the caller's active account.
  const unowned = store.createTask({ prompt: 'shared', cwd: dir, model: 'opus' });
  const r3 = await callApi(ctxOf('bob'), 'POST', `/api/tasks/${unowned.id}/slash`, { name: '/usage' });
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  assert.match(lastSlash(unowned.id), /bob@example\.com · Max/);
});

test('multiplayer /usage ignores legacy env accounts when multiplayer registry is active', async () => {
  process.env.TASKDESK_ACCOUNT_LEGACY_TOKEN = `sk-ant-oat01-${'l'.repeat(30)}`;
  process.env.TASKDESK_ACCOUNT_LEGACY_EMAIL = 'legacy-env@example.com';
  try {
    const t = store.createTask({ prompt: 'env present', cwd: dir, model: 'opus', owner: 'alice' });
    store.updateTask(t.id, { account: 'alice-example-com' });
    const res = await callApi(ctxOf('alice'), 'POST', `/api/tasks/${t.id}/slash`, { name: '/usage' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const text = lastSlash(t.id);
    assert.match(text, /alice@example\.com · Max 20x/);
    assert.doesNotMatch(text, /legacy-env@example\.com/);
  } finally {
    delete process.env.TASKDESK_ACCOUNT_LEGACY_TOKEN;
    delete process.env.TASKDESK_ACCOUNT_LEGACY_EMAIL;
  }
});

test('single-user server mode keeps using listAccounts() for /usage', async () => {
  process.env.TASKDESK_ACCOUNT_MAIN_TOKEN = `sk-ant-oat01-${'m'.repeat(30)}`;
  process.env.TASKDESK_ACCOUNT_MAIN_EMAIL = 'single@example.com';
  process.env.TASKDESK_ACCOUNT_MAIN_PLAN = 'Max';
  fs.rmSync(peopleFile, { force: true });
  people.reloadPeople();
  try {
    assert.equal(people.isMultiplayer(), false);
    const t = store.createTask({ prompt: 'single user', cwd: dir, model: 'opus' });
    const res = await callApi({ person: null, actor: { kind: 'system' } }, 'POST', `/api/tasks/${t.id}/slash`, { name: '/usage' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const text = lastSlash(t.id);
    assert.match(text, /single@example\.com · Max/);
    assert.doesNotMatch(text, /alice@example\.com/);
  } finally {
    delete process.env.TASKDESK_ACCOUNT_MAIN_TOKEN;
    delete process.env.TASKDESK_ACCOUNT_MAIN_EMAIL;
    delete process.env.TASKDESK_ACCOUNT_MAIN_PLAN;
    fs.writeFileSync(peopleFile, peopleJson);
    people.reloadPeople();
  }
});
