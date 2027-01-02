// A server's setup checklist while the person's computer is away: its desktop app said Cua Driver is ready there,
// then the computer went offline (asleep, its lid closed). "Computer use" stays done, as "Connect your computer" does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-setup-cua-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(path.join(data, 'people', 'ann'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'homes');
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.GH_CONFIG_DIR = path.join(dir, 'gh');
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [{ id: 'ann', name: 'Ann', linuxUser: 'td-ann', admin: true, git: { name: 'ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }));
// Ann said yes to computer use (the welcome tour, or Settings › Your computer › Computer use).
fs.writeFileSync(path.join(data, 'people', 'ann', 'settings.json'), JSON.stringify({ features: { computerUse: true } }));
// Her kit (run as td-ann) lists no connectors: no real sudo.
const sudo = path.join(dir, 'sudo');
fs.writeFileSync(sudo, '#!/bin/sh\necho \'{"connectors":[]}\'\n', { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = sudo;

const mc = await import('./macchannel.ts');
const { callApi } = await import('./tools.ts');
const { markSocketConn } = await import('./routes/router.ts');
// Ann's Mac on the server's network; it joined with her own code, so it pairs at once.
mc.setWhois(async () => ({ node: { id: 'nMac', name: 'anns-mac' }, os: 'macOS', login: 'ann@taskdesk.invalid' }));
mc.setSelfNode(async () => 'nBox');
mc.setOwnJoinForTest(async () => true);
const sock = path.join(dir, 'serve.sock');
const server = http.createServer((_q, r) => r.end());
server.on('connection', markSocketConn);
server.on('upgrade', (req, socket, head) => {
  req.headers['x-forwarded-for'] = '100.64.0.201';
  void mc.handleMacUpgrade(req, socket, head, { person: 'ann', actor: { kind: 'person', person: 'ann' } });
});
await new Promise<void>((r) => server.listen(sock, r));
after(() => {
  mc.setOwnJoinForTest(null);
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ctx = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const item = async (id: string) => {
  const r = await callApi(ctx, 'GET', '/api/setup-items');
  const i = (r.body as { items: { id: string; state: string; detail?: string }[] }).items.find((x) => x.id === id);
  return { state: i?.state, detail: i?.detail };
};

test('Computer use stays done while the computer whose Cua Driver was ready is offline', async () => {
  const ws = new WebSocket(`ws+unix://${sock}:/macchannel`, { headers: { 'x-taskdesk': '1' } });
  await new Promise<void>((r, j) => (ws.once('open', () => r()), ws.once('error', j)));
  // What a Mac's own service says when Cua Driver is there with both switches on (`cuaHere` in macagent.ts).
  ws.send(JSON.stringify({ t: 'hello', host: 'anns-mac', platform: 'mac', version: '0.6.4', caps: [], cua: { accessibility: true, screenRecording: true } }));
  await until('online with Cua Driver', () => mc.macStatus('ann').macs.some((m) => m.online && m.info?.cua));
  assert.deepEqual(await item('cua'), { state: 'done', detail: 'Ready on your computer' });

  // The lid closes: the channel goes.
  ws.close();
  await until('offline', () => !mc.macStatus('ann').online);
  assert.deepEqual(await item('mac'), { state: 'done', detail: 'Paired, offline now' });
  assert.deepEqual(await item('cua'), { state: 'done', detail: 'Ready on your computer' }, 'nothing changed on the computer: Computer use is still set up there');
});
