// An admin removes a provider (routes/accounts.ts): everyone who had it as their default starts new chats and webhook
// chats on Automatic again, not only the admin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-removeddefault-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'homes');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_RUNAS_SUDO = '/bin/false';
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
const person = (id: string, admin: boolean, port: number) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(dir, 'data', 'people.json'), JSON.stringify({ people: [person('ann', true, 7400), person('bob', false, 7401), person('cal', false, 7402)] }));
for (const id of ['ann', 'bob', 'cal']) fs.mkdirSync(path.join(dir, 'homes', `td-${id}`), { recursive: true });

const { callApi } = await import('./tools.ts');
const { asPerson } = await import('./settings.ts');
const { startTaskFromWebhook } = await import('./routes/tasks.ts');
const as = (id: string) => ({ person: id, actor: { kind: 'person' as const, person: id } });
const home = (id: string) => path.join(dir, 'homes', `td-${id}`);
const pick = { provider: 'openrouter', model: 'z-ai/glm-5' };

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('a provider an admin removes is nobody’s default any more', async () => {
  assert.equal((await callApi(as('ann'), 'POST', '/api/providers', { kind: 'openrouter' })).status, 200);
  for (const id of ['ann', 'bob']) assert.equal((await callApi(as(id), 'POST', '/api/use', pick)).status, 200);
  assert.equal((await callApi(as('cal'), 'POST', '/api/use', { provider: 'claude', model: 'sonnet' })).status, 200);
  assert.equal((await callApi(as('ann'), 'POST', '/api/providers/openrouter/delete')).status, 200);
  const got: Record<string, unknown> = {};
  for (const id of ['ann', 'bob']) {
    const shown = ((await callApi(as(id), 'GET', '/api/providers?fast=1')).body as { use: { provider: string; model: string } }).use;
    // What each app posts: the web the shown default, the phones no provider.
    const web = await callApi(as(id), 'POST', '/api/tasks', { prompt: 'hi', cwd: home(id), ...shown });
    const phone = await callApi(as(id), 'POST', '/api/tasks', { prompt: 'hi', cwd: home(id), model: '' });
    const hook = await asPerson(id, () => startTaskFromWebhook({ person: id, actor: { kind: 'system' } }, { prompt: 'hi', note: 'n', webhookName: 'ci' }));
    got[id] = { shown: shown.provider, web: web.status, phone: phone.status, hook: hook.status };
  }
  const fine = { shown: 'auto', web: 200, phone: 200, hook: 201 };
  assert.deepEqual(got, { ann: fine, bob: fine });
  const calUse = ((await callApi(as('cal'), 'GET', '/api/providers?fast=1')).body as { use: { provider: string; model: string } }).use;
  assert.deepEqual(calUse, { provider: 'claude', model: 'sonnet' });
});
