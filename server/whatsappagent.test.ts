// WhatsApp linking, unlinking and the live link status (QR and pairing code) are the person's own click only: an
// agent's request (multiplayer actor kind agent, or single-user `via`) must get 403 and leave the auth folder alone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wa-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const wa = await import('./whatsapp.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { Router } = await import('./routes/router.ts');
const whatsappRoutes = await import('./routes/whatsapp.ts');
type Ctx = import('./ctx.ts').Ctx;

let sockets = 0;
wa.setBaileysForTest({
  useMultiFileAuthState: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
  fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1] }),
  makeWASocket: () => {
    sockets++;
    throw new Error('no socket in this test');
  },
  makeCacheableSignalKeyStore: (k: unknown) => k,
  Browsers: { ubuntu: () => ['Ubuntu', 'Chrome', '1'] },
  DisconnectReason: { loggedOut: 401, restartRequired: 515 },
} as never);

const router = new Router();
whatsappRoutes.register(router);
const agent: Ctx = { person: 'bob', actor: { kind: 'agent', taskId: 'abcd1234', person: 'bob' } };
const localAgent: Ctx = { ...LOCAL_CTX, via: 'abcd1234' };
let current: Ctx = agent;
const server = http.createServer((req, res) => void router.handle(current, req, res, new URL(req.url ?? '/', 'http://localhost')));
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => server.close());

function call(ctx: Ctx, method: string, p: string, body?: unknown): Promise<{ status: number; text: string }> {
  current = ctx;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const r = http.request(`${base}${p}`, { method, headers: { host: 'localhost', 'content-type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    r.on('error', reject);
    r.end(payload);
  });
}

const authDir = (person: string) => path.join(data, 'whatsapp', person, 'auth');
function seedAuth(person: string) {
  const d = authDir(person);
  fs.mkdirSync(d, { recursive: true });
  const marker = path.join(d, 'creds.json');
  fs.writeFileSync(marker, JSON.stringify({ me: { id: '15550001:1@s.whatsapp.net' } }));
  return marker;
}

test('an agent cannot read the WhatsApp link status (the live QR and pairing code)', async () => {
  assert.equal((await call(agent, 'GET', '/api/whatsapp/status')).status, 403);
  assert.equal((await call(localAgent, 'GET', '/api/whatsapp/status')).status, 403);
  // The cheap summary (masked number, state) stays readable.
  assert.equal((await call(agent, 'GET', '/api/whatsapp')).status, 200);
});

test('an agent cannot start or stop linking the person\'s WhatsApp, and its keys stay', async () => {
  const marker = seedAuth('bob');
  const linked = await call(agent, 'POST', '/api/whatsapp/link', { phone: '+15550123' });
  assert.equal(linked.status, 403, linked.text);
  assert.equal(sockets, 0, 'no WhatsApp socket was started');
  assert.ok(fs.existsSync(marker), 'the link did not wipe the auth folder');

  const unlinked = await call(localAgent, 'POST', '/api/whatsapp/unlink');
  assert.equal(unlinked.status, 403, unlinked.text);
  assert.ok(fs.existsSync(marker), 'unlink did not delete the auth folder');
});
