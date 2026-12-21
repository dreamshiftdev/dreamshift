// Starting and finishing a connector OAuth sign-in through /api/logins/login and /api/logins/finish is the person's
// own click only: an agent of the person must get 403 and must not use up a started sign-in's state.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logins-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const person = (id: string, port: number) => ({ id, name: id, linuxUser: `td-${id}`, admin: id === 'alice', git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice', 7391)] }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { Router } = await import('./routes/router.ts');
const loginsRoutes = await import('./routes/logins.ts');
const { rememberSignin } = await import('./oauthcallback.ts');
type Ctx = import('./ctx.ts').Ctx;

const router = new Router();
loginsRoutes.register(router);
const server = http.createServer((req, res) => {
  const who = typeof req.headers['x-test-person'] === 'string' ? req.headers['x-test-person'] : null;
  const agent = req.headers['x-test-agent'] === '1';
  const ctx: Ctx = who ? { person: who, actor: agent ? { kind: 'agent', taskId: 'abcd1234', person: who } : { kind: 'person', person: who } } : { person: null, actor: { kind: 'system' } };
  void router.handle(ctx, req, res, new URL(req.url ?? '/', 'http://localhost'));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => server.close());

function call(who: string, agent: boolean, method: string, p: string, body?: unknown): Promise<{ status: number; text: string }> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const r = http.request(`${base}${p}`, { method, headers: { host: 'localhost', 'content-type': 'application/json', 'x-test-person': who, ...(agent ? { 'x-test-agent': '1' } : {}) } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    r.on('error', reject);
    r.end(payload);
  });
}

test('an agent cannot start a connector sign-in', async () => {
  const r = await call('alice', true, 'POST', '/api/logins/login', { name: 'slack', redirect: 'http://127.0.0.1:43210/oauth/cb' });
  assert.equal(r.status, 403, r.text);
});

test('an agent cannot finish a started sign-in or use up its state', async () => {
  rememberSignin('https://auth.example.com/authorize?state=agent-finish-state', 'alice', 'slack');
  const url = 'http://127.0.0.1:43210/oauth/cb?code=code123&state=agent-finish-state';
  const byAgent = await call('alice', true, 'POST', '/api/logins/finish', { name: 'slack', url });
  assert.equal(byAgent.status, 403, byAgent.text);
  const byPerson = await call('alice', false, 'POST', '/api/logins/finish', { name: 'slack', url });
  assert.equal(byPerson.status, 200, byPerson.text);
  const again = await call('alice', false, 'POST', '/api/logins/finish', { name: 'slack', url });
  assert.equal(again.status, 403, again.text);
});
