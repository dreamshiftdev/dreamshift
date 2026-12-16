// Settings > Agent browser > Network exit per site (routes/browser.ts): POST /api/browser/routes is the admin's;
// non-admin people and their agents get 403 and the routes file stays unchanged.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-browserroutes-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_BROWSER = 'off';
process.env.TASKDESK_BROWSER_EXITS = 'careful=http://127.0.0.1:9';
const person = (id: string, name: string, admin: boolean) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name, email: `${id}@example.com` },
  gateway: { port: admin ? 4101 : 4102 },
  accountOrder: [],
  allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { callApi } = await import('./tools.ts');
const { loadSiteRoutes } = await import('./browsernet.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const agent = (p: string) => ({ person: p, actor: { kind: 'agent' as const, taskId: 't1', person: p }, via: 't1' });

test('only an admin person changes the server browser site routes', async () => {
  assert.deepEqual(loadSiteRoutes(), {});
  for (const who of [ctx('bob'), agent('bob')]) {
    const r = await callApi(who, 'POST', '/api/browser/routes', { site: 'bank.example', exit: 'careful' });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.deepEqual(loadSiteRoutes(), {}, 'no route saved');
  }
  const get = await callApi(ctx('bob'), 'GET', '/api/browser/routes');
  assert.equal(get.status, 200, 'the list stays readable');
  // No exits configured: the admin's change saves without starting a local proxy.
  delete process.env.TASKDESK_BROWSER_EXITS;
  const ok = await callApi(ctx('ann'), 'POST', '/api/browser/routes', { site: 'admin.example', exit: 'default' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(loadSiteRoutes(), {});
});
