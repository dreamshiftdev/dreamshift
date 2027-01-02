// Removing a person from a shared server ends their messengers at once, not only at the next start: their Telegram bot
// is no longer read and their WhatsApp link closes, while everyone else's stay. A fake Bot API and a fake socket.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-rmmsg-'));
const data = path.join(dir, 'data');
const save = (file: string, v: unknown) => {
  fs.mkdirSync(path.dirname(path.join(data, file)), { recursive: true });
  fs.writeFileSync(path.join(data, file), JSON.stringify(v));
};
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
const stub = path.join(dir, 'stub');
fs.writeFileSync(stub, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
const person = (id: string, admin: boolean, port: number) => ({ id, name: id, linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
save('people.json', { people: [person('ann', true, 7001), person('bob', false, 7002)] });
const TOKENS = { ann: '100000001:AAanntokenanntokenanntokenanntoken01', bob: '100000002:AAbobtokenbobtokenbobtokenbobtoken01' };
for (const [id, token] of Object.entries(TOKENS)) {
  save(`channels/telegram/${id}/config.json`, { bot: `${id}_bot`, botId: token.split(':')[0], allow: ['7'], chatId: '7', offset: 0 });
  save(`whatsapp/${id}/auth/creds.json`, {});
}
Object.assign(process.env, { TASKDESK_DATA: data, HOME: dir, TASKDESK_MOBILE: '0', TASKDESK_PEOPLE_HOME: path.join(dir, 'homes'), TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'), TASKDESK_CLAUDE: stub, TASKDESK_RUNAS_SUDO: stub });

/** The bots whose updates are being asked for right now. */
const reading = new Set<string>();
const api = http.createServer((req, res) => {
  req.resume();
  const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '') ?? [];
  if (method !== 'getUpdates') return res.end(JSON.stringify({ ok: true, result: true }));
  reading.add(token);
  res.on('close', () => reading.delete(token));
});
await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
process.env.TASKDESK_TELEGRAM_API = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

const { until } = await import('./testuntil.ts');
const { dropPerson } = await import('./people.ts');
const { channels, store } = await import('./channels.ts');
const tg = await import('./telegram.ts');
const wa = await import('./whatsapp.ts');
await Promise.all([import('./slack.ts'), import('./discord.ts'), import('./email.ts')]);

after(() => {
  for (const c of channels()) for (const id of ['ann', 'bob']) c.stop?.(id);
  api.closeAllConnections();
  api.close();
});

test("a removed person's messengers end at once, the others' stay", async () => {
  const ended: number[] = [];
  let made = 0;
  wa.setBaileysForTest({
    useMultiFileAuthState: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1] }),
    makeWASocket: () => {
      const n = made++;
      return { user: { id: `1555010${n}:7@s.whatsapp.net` }, ev: { on: (name: string, fn: (u: unknown) => void) => void (name === 'connection.update' && setImmediate(() => fn({ connection: 'open' }))) }, end: () => void ended.push(n), updateProfilePicture: async () => {} };
    },
    makeCacheableSignalKeyStore: (k: unknown) => k,
    Browsers: { ubuntu: () => ['Ubuntu', 'Chrome', '1'] },
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
  } as never);
  for (const [id, token] of Object.entries(TOKENS)) store('telegram', () => ({ allow: [] })).setSecret(id, { token });
  tg.startTelegram();
  wa.startWhatsApp(['ann', 'bob']);
  await until('both bots are read', () => reading.has(TOKENS.ann) && reading.has(TOKENS.bob));
  await until('both WhatsApp links are up', () => wa.whatsappLive('ann') && wa.whatsappLive('bob'));

  assert.equal(dropPerson('bob'), true);

  await until("Bob's bot is no longer read", () => !reading.has(TOKENS.bob), 5000);
  assert.equal(wa.whatsappLive('bob'), false);
  assert.deepEqual(ended, [1], "only Bob's WhatsApp link closed");
  assert.equal(wa.whatsappLive('ann'), true);
  assert.ok(reading.has(TOKENS.ann), "Ann's bot is still read");
  for (const c of channels()) assert.equal(typeof c.stop, 'function', `${c.label} can be ended`);
});
