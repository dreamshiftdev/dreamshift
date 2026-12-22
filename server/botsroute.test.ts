// GET /api/bots?all=1: an admin person sees every person's Bots, but an admin's task agent must not get the
// cross-person list (it stays on its own person's Bots).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bots-route-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_BOTS = 'on';

const person = (id: string, admin: boolean) => ({
  id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', true), person('bob', false)] }));

const store = await import('./store.ts');
const bots = await import('./bots.ts');
const { callApi } = await import('./tools.ts');

const bot = bots.botFrom({ name: 'Bob Bot', job: 'Keep the bob project green.' }, null, 'abcdef12', Date.now());
if ('error' in bot) throw new Error(bot.error);
const task = store.createTask({
  prompt: bot.job, cwd: data, model: '', provider: 'claude', title: 'Bob Bot',
  owner: 'bob', createdBy: { kind: 'person', person: 'bob' },
});
store.updateTask(task.id, { bot, status: 'input', pending: null });

const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const annVia: Parameters<typeof callApi>[0] = { ...ann, via: 't1' };
const names = (r: { body: unknown }) => JSON.stringify(r.body);

test('an admin agent cannot use ?all=1 to list every person\'s Bots', async () => {
  const admin = await callApi(ann, 'GET', '/api/bots?all=1');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  assert.ok(names(admin).includes('Bob Bot'), 'an admin person still sees everyone');

  for (const who of [annAgent, annVia]) {
    const all = await callApi(who, 'GET', '/api/bots?all=1');
    assert.equal(all.status, 403, JSON.stringify(all.body));
    assert.equal(names(all).includes('Bob Bot'), false, 'no other person\'s Bot leaks');
    const own = await callApi(who, 'GET', '/api/bots');
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(names(own).includes('Bob Bot'), false, 'without all=1 an agent sees only its own person\'s Bots');
  }
});
