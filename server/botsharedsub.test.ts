import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PEOPLE } from './testservice.ts';

test('a Bot shares the Claude usage window with teammates on that account only', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bot-share-'));
  const data = path.join(dir, 'data');
  Object.assign(process.env, { HOME: dir, TASKDESK_DATA: data, TASKDESK_MODE: 'server', TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'), TASKDESK_ACCOUNT_USAGE: 'off', TASKDESK_PRICES: 'off' });
  fs.mkdirSync(path.join(data, 'usage'), { recursive: true });
  fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify(PEOPLE));
  const now = Date.parse('2026-12-16T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const reg = await import('./serveraccounts.ts');
  const registry = reg.loadRegistry();
  registry.accounts.push({ id: 'team', owner: 'ann', sharedWith: ['bob'], label: 'TEAM', email: 'team@example.com', org: '', plan: '',
    usage: { fiveHour: null, sevenDay: { pct: 70, resetsAt: now + 86400000 }, at: now } });
  reg.saveRegistry(registry);
  const store = await import('./store.ts');
  t.after(() => { store.flushTasks(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { botAiLimitReached } = await import('./runner.ts');
  const { callApi } = await import('./tools.ts');
  const ctx = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
  const { id } = store.createTask({ owner: 'ann', prompt: 'Review', cwd: dir, model: 'opus' });
  const { botFrom } = await import('./bots.ts');
  const limit = (pct: number) => {
    const bot = botFrom({ name: 'Reviewer', job: 'Review', aiLimit: { mode: 'subscription', pct } }, null, id);
    if ('error' in bot) throw new Error(bot.error);
    store.updateTask(id, { bot });
  };
  limit(50);
  const row = (p: string, a: string, task: string, i: number) => JSON.stringify({ t: now - 1000, p, a, task, k: 'task', m: 'claude-opus-4-1', i, o: 0, cr: 0, cw: 0 });
  fs.writeFileSync(path.join(data, 'usage', '2026-12-16.jsonl'), [
    row('ann', 'team', id, 10000), row('bob', 'team', 'other', 90000), row('bob', 'private', 'unrelated', 900000),
  ].join('\n') + '\n');
  const list = (await callApi(ctx, 'GET', '/api/bots')).body as { id: string; aiSubPct: number }[];
  assert.equal(list.find((b) => b.id === id)?.aiSubPct, 7); // 10% of the shared account's 70%
  assert.equal(botAiLimitReached(store.getTask(id)!, now), false);
  limit(5);
  assert.equal(botAiLimitReached(store.getTask(id)!, now), true);
});
