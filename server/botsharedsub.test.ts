// On a shared server, a Claude account shared with everyone. Bob's use of it fills the account's weekly %,
// and Ann's Bot with a "% of subscription" limit must not be paused as if that use were the Bot's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'UTC';
const NOW = Date.parse('2026-12-16T12:00:00Z'); // Wednesday
Date.now = () => NOW;
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'td-sharedsub-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(path.join(data, 'usage'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_PRICES = 'off';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: id === 'ann', git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob')] }));

const H = 3_600_000;
const reg = await import('./serveraccounts.ts');
const accounts = await import('./accounts.ts');
const store = await import('./store.ts');
const bots = await import('./bots.ts');
const { botAiLimitReached } = await import('./runner.ts');
const { callApi } = await import('./tools.ts');

const row = (t: number, p: string, task: string, i: number) =>
  fs.appendFileSync(path.join(data, 'usage', `${new Date(t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t, p, task, k: 'task', m: 'claude-opus-4-1', a: 'team-example-com', i, o: 0, cr: 0, cw: 0 }) + '\n');

test("other people's use of a shared Claude account is not counted as Ann's Bot's", async () => {
  const windowStart = NOW - 2 * 24 * H;
  const r = reg.loadRegistry();
  r.accounts.push({ id: 'team-example-com', label: 'TEAM', email: 'team@example.com', plan: '', org: '', owner: 'ann', sharedWith: ['*'],
    usage: { fiveHour: null, sevenDay: { pct: 70, resetsAt: windowStart + 7 * 24 * H }, at: NOW } } as never);
  reg.saveRegistry(r);
  accounts._resetRegistry();
  const bobs = store.createTask({ prompt: 'bob work', cwd: dir, model: 'opus', owner: 'bob' } as never);
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'ann' } as never);
  const b = bots.botFrom({ name: 'Limited', job: 'j', aiLimit: { mode: 'subscription', pct: 50 } }, null, t.id);
  if ('error' in b) throw new Error(b.error);
  store.updateTask(t.id, { bot: b });
  row(windowStart + 4 * H, 'bob', bobs.id, 20_000_000); // Bob's own chats fill the shared account
  row(NOW - 2 * H, 'ann', t.id, 100_000); // Ann's Bot used a sliver
  const reached = botAiLimitReached(store.getTask(t.id)!, NOW);
  const list = (await callApi({ person: 'ann', actor: { kind: 'person', person: 'ann' } } as never, 'GET', '/api/bots')).body as { id: string; aiSubPct: number }[];
  assert.equal(reached, false);
  assert.ok((list.find((x) => x.id === t.id)?.aiSubPct ?? 99) < 1);
});
