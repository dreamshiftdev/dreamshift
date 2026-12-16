// Telegram: another person on the same server cannot connect the same bot token (two getUpdates pollers would split
// the bot's messages), like Discord, Slack and Email.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tgbot-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
const TOKEN = '123456789:AAtesttokentesttokentesttokentest01';
const api = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '');
    req.resume();
    const send = (j: unknown) => res.end(JSON.stringify(j));
    if (!m || m[1] !== TOKEN) return send({ ok: false, description: 'Unauthorized' });
    if (m[2] === 'getMe') return send({ ok: true, result: { id: 42, username: 'test_bot' } });
    if (m[2] === 'getUpdates') return setTimeout(() => send({ ok: true, result: [] }), 20);
    return send({ ok: true, result: true });
  });
});
await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
process.env.TASKDESK_TELEGRAM_API = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
const tg = await import('./telegram.ts');

after(async () => {
  tg.telegramUnlink('ann');
  tg.telegramUnlink('bob');
  api.closeAllConnections?.();
  await new Promise<void>((r) => api.close(() => r()));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('another person cannot connect the same Telegram bot; its owner can reconnect and release it', async () => {
  const first = await tg.setToken('ann', TOKEN);
  assert.equal(first.bot, 'test_bot');
  await assert.rejects(() => tg.setToken('bob', TOKEN), /connected this bot already/);
  assert.equal(tg.telegramStatus('bob').bot, null, 'Bob saved no bot');
  // The same person can update/reconnect their own token.
  assert.equal((await tg.setToken('ann', TOKEN)).bot, 'test_bot');
  // Once Ann disconnects, Bob may connect it.
  tg.telegramUnlink('ann');
  const bob = await tg.setToken('bob', TOKEN);
  assert.equal(bob.bot, 'test_bot');
});
