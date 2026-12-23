// The web's sends repeat safely (#2979, #2973): a reply sent again with the same Idempotency-Key (Retry after a lost
// answer) reaches the agent once, as on the phone listener (idempotency.ts). Runs server/index.ts in a child process
// with its own data folder (no service sockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { until } from './testuntil.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

test('a web reply sent again with the same Idempotency-Key reaches the task once, and every message carries its key', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webidem-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(dir, 'home'));
  fs.mkdirSync(data);
  const now = Date.now();
  fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify([{ id: 'aaaa0001', title: 'T', prompt: 'x', cwd: dir, model: 'm', status: 'input', busy: false, pending: 'reply', sessionId: null, autoTurns: 0, costUsd: 0, createdAt: now, updatedAt: now, queue: [], lastMode: 'continue' }]));
  fs.mkdirSync(path.join(data, 'events'));
  fs.writeFileSync(path.join(data, 'events', 'aaaa0001.jsonl'), `${JSON.stringify({ id: 'done1', at: now, kind: 'done', summary: 'Done', nextSteps: [{ label: 'Only once please', kind: 'here' }] })}\n`);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Alex', keepAwake: false, onboardedAt: 1 }));
  const port = await freePort();
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: path.join(dir, 'home'), TASKDESK_DATA: data, TASKDESK_PORT: String(port), TASKDESK_MOBILE: '0', TASKDESK_CLAUDE: '/usr/bin/false', TASKDESK_RETRO: 'off' };
  const child = spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  try {
    await until('the service to start', () => log.includes(`127.0.0.1:${port}`), 10_000, { detail: () => log });
    let base = `http://127.0.0.1:${port}/api/tasks/aaaa0001`;
    const post = (action: string, body: object, key?: string) =>
      fetch(`${base}/${action}`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: JSON.stringify(body) });
    const send = (key?: string) => post('reply', { text: 'Only once please', mode: 'wait' }, key);
    const first = await send('web-0123456789abcdef');
    assert.equal(first.status, 200);
    const again = await send('web-0123456789abcdef');
    assert.equal(again.status, 200);
    assert.equal(again.headers.get('idempotent-replay'), 'true', 'Retry gets the first answer');
    const mine = async () => ((await (await fetch(`${base}/events`, { headers: { 'x-taskdesk': '1' } })).json()) as { kind: string; text?: string; sendKey?: string }[]).filter((e) => e.kind === 'user' && e.text === 'Only once please').map((e) => e.sendKey);
    // The chat's copy carries the key, so the app tells two messages with the same text apart (web/outbox.ts).
    assert.deepEqual(await mine(), ['web-0123456789abcdef']);
    // A new message (a new key) is a new send.
    assert.equal((await send('web-fedcba9876543210')).status, 200);
    assert.deepEqual(await mine(), ['web-0123456789abcdef', 'web-fedcba9876543210']);
    // The same words from a next step carry its key, and a message sent without a key gets one of its own.
    assert.equal((await post('next', { index: 0 }, 'web-00000000000next')).status, 200);
    assert.equal((await send()).status, 200);
    const keys = await mine();
    assert.equal(keys[2], 'web-00000000000next');
    assert.match(keys[3] ?? '', /^[0-9a-f-]{36}$/);
    // So does a chat's first message: the same text sent right after it is another message.
    const made = await fetch(`http://127.0.0.1:${port}/api/tasks`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'application/json', 'idempotency-key': 'new-task:bbbb0002' }, body: JSON.stringify({ id: 'bbbb0002', prompt: 'Only once please', cwd: dir, model: 'm' }) });
    assert.equal(made.status, 200, await made.clone().text());
    base = base.replace('aaaa0001', ((await made.json()) as { id: string }).id);
    assert.match((await mine())[0] ?? '', /^[0-9a-f-]{36}$/);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
