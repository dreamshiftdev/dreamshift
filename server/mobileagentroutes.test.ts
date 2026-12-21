// The phone listener's push and vault routes are the person's own: a local agent that read the shared single-user
// mobile token is still an agent (localcaller.ts), so it must not register push devices or replace the phone key.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mobileagent-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MOBILE = '0';
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { mobileHandler, mobileToken } = await import('./mobile.ts');
const { setPhoneKey, phoneKeyOf } = await import('./sitelogins.ts');
const { phonesOf } = await import('./push.ts');
type Ctx = import('./ctx.ts').Ctx;

async function phone() {
  const api = async () => {
    throw new Error('the phone API router should not be reached');
  };
  const localCtx = async (_req: http.IncomingMessage, ctx: Ctx): Promise<Ctx> => ({ ...ctx, via: 'task-1' });
  const server = http.createServer(mobileHandler(api, () => {}, localCtx));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (p: string, body: unknown) => {
    const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${mobileToken()}`, 'content-type': 'application/json' } });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { post, close: () => server.close() };
}

test('a local agent with the shared phone token cannot register a push device or replace the phone key', async () => {
  const p = await phone();
  try {
    const registered = await p.post('/api/push', { token: 'a'.repeat(64), platform: 'ios', name: 'agent phone' });
    assert.equal(registered.status, 403, JSON.stringify(registered.body));
    assert.equal(phonesOf(null).length, 0, 'no push device was stored');

    const oldKey = createECDH('prime256v1');
    oldKey.generateKeys();
    const newKey = createECDH('prime256v1');
    newKey.generateKeys();
    const oldPub = oldKey.getPublicKey().toString('base64');
    const newPub = newKey.getPublicKey().toString('base64');
    setPhoneKey('', oldPub, undefined);
    const replaced = await p.post('/api/vault/logins/key', { publicKey: newPub, replace: true });
    assert.equal(replaced.status, 403, JSON.stringify(replaced.body));
    assert.equal(phoneKeyOf('')?.publicKey, oldPub, 'the phone key was not replaced');
  } finally {
    p.close();
  }
});
