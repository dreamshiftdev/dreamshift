// Server browser site routes: only an admin person changes the server-wide table; agents may still move a site
// (for example to careful) when a check blocks them, as the prompts and UI document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-browserroutes-'));
const data = path.join(root, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_BROWSER = 'off';
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_BROWSER_EXITS;
const person = (id: string, admin: boolean) => ({
  id,
  name: id === 'ann' ? 'Ann' : 'Bob',
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name: id, email: `${id}@example.com` },
  gateway: { port: 7400 },
  accountOrder: [],
  allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', true), person('bob', false)] }));

const { callApi } = await import('./tools.ts');
const { reloadPeople } = await import('./people.ts');
reloadPeople();
const { LOCAL_CTX } = await import('./ctx.ts');

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const bobsAgent = { person: 'bob', actor: { kind: 'agent' as const, taskId: 'task-1234', person: 'bob' } };
const route = (ctx = LOCAL_CTX, site = 'site.example') => callApi(ctx, 'POST', '/api/browser/routes', { site, exit: 'default' });
const sites = async (ctx = LOCAL_CTX) => ((await callApi(ctx, 'GET', '/api/browser/routes')).body as { sites: Record<string, string> }).sites;

test('a non-admin person cannot change server browser routes; admin and agents keep working', async () => {
  const refused = await route(bob, 'bank.example');
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, { error: 'Only an admin of this server changes site routes.' });
  assert.deepEqual(await sites(bob), {}, 'a refused request wrote no route');

  // The default exit keeps these allowed calls from starting the in-process local proxy listener.
  assert.equal((await route(bobsAgent, 'mail.example')).status, 200);
  assert.equal((await route(ann, 'bank.example')).status, 200);
  assert.deepEqual(await sites(ann), {});
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));
