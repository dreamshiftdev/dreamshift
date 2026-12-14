// A server-browser tool call that hangs must not hold the browser's one-at-a-time queue once its session is gone or
// the engine cancelled it (Stop): later calls, also other tasks', run at once and the connector is told to cancel.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-call-cancel-'));
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
const log = path.join(dir, 'upstream.log');
const seen = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);

// The connector: answers every request at once, except `slow`, which it never answers. It logs each slow/fast call and
// each cancellation it gets.
const upstream = `
const fs = require('node:fs');
const note = (s) => fs.appendFileSync(${JSON.stringify(log)}, s + '\\n');
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.method === 'notifications/cancelled') return note('cancelled ' + m.params.requestId);
  if (m.id === undefined) return;
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'slow' }, { name: 'fast' }] } });
  else if (m.method === 'tools/call' && m.params.name === 'slow') note('slow ' + m.id);
  else if (m.method === 'tools/call') { note('fast ' + m.id); send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'fast done' }] } }); }
  else send({ jsonrpc: '2.0', id: m.id, result: {} });
});
`;
const cfg = { command: process.execPath, args: ['-e', upstream] };

const { proxyServer, closeProxies } = await import('./mcpproxy.ts');

after(() => {
  closeProxies();
  fs.rmSync(dir, { recursive: true, force: true });
});

// The engine's side of one session, closed like the Agent SDK closes its SDK server transports at the end of a query.
function session() {
  const t = {
    sent: [] as { id?: unknown; result?: unknown; error?: unknown }[],
    closed: false,
    onmessage: undefined as ((m: unknown) => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    async start() {},
    async send(m: never) {
      if (t.closed) throw new Error('Transport is closed');
      t.sent.push(m);
    },
    async close() {
      t.closed = true;
      t.onclose?.();
    },
  };
  return t;
}

// Each test gets a browser of its own. The connectors run in the tmp folder, not in `dir`: on Windows a connector
// still exiting would keep `dir` busy.
async function open(task: string, browser: string) {
  const s = session();
  const srv = proxyServer(`browser_${browser}`, cfg, os.tmpdir(), { tabs: { task, mark: () => {} } });
  await srv.instance.connect(s as never);
  return Object.assign(s, { instance: srv.instance });
}

const call = (id: number, name: string) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } });

async function hang(s: ReturnType<typeof session>, id: number) {
  const before = seen().filter((l) => l.startsWith('slow ')).length;
  s.onmessage!(call(id, 'slow'));
  await until('the slow call reached the connector', () => seen().filter((l) => l.startsWith('slow ')).length > before, 15_000);
}

test('a hung browser call of a closed session does not hold the next task’s call', async () => {
  const a = await open('task-a', 'one');
  await hang(a, 1);
  await a.close(); // the task's query ended (stopped, closed, archived)

  const b = await open('task-b', 'one');
  b.onmessage!(call(2, 'fast'));
  const reply = await until('task-b’s call is answered', () => b.sent.find((m) => m.id === 2), 8_000, { detail: () => JSON.stringify(b.sent) });
  assert.ok(reply.result, JSON.stringify(reply));
  await until('the connector is told the hung call is cancelled', () => seen().some((l) => l.startsWith('cancelled ')), 5_000, { detail: () => seen().join('\n') });
});

test('the engine cancelling a hung browser call (Stop) frees the queue for other tasks', async () => {
  const a = await open('task-a', 'two');
  const cancelledBefore = seen().filter((l) => l.startsWith('cancelled ')).length;
  await hang(a, 10);
  a.onmessage!({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 10, reason: 'interrupted' } });

  const b = await open('task-b', 'two');
  b.onmessage!(call(11, 'fast'));
  const reply = await until('task-b’s call is answered', () => b.sent.find((m) => m.id === 11), 8_000, { detail: () => JSON.stringify(b.sent) });
  assert.ok(reply.result, JSON.stringify(reply));
  await until('the connector is told the hung call is cancelled', () => seen().filter((l) => l.startsWith('cancelled ')).length > cancelledBefore, 5_000);
  assert.ok(!a.sent.some((m) => m.id === 10), 'a cancelled request gets no answer');
});

test('closing the proxy instance cancels its hung browser call and frees the queue', async () => {
  const a = await open('task-a', 'three');
  const cancelledBefore = seen().filter((l) => l.startsWith('cancelled ')).length;
  await hang(a, 20);
  await a.instance.close();

  const b = await open('task-b', 'three');
  b.onmessage!(call(21, 'fast'));
  const reply = await until('task-b’s call is answered', () => b.sent.find((m) => m.id === 21), 8_000, { detail: () => JSON.stringify(b.sent) });
  assert.ok(reply.result, JSON.stringify(reply));
  await until('the connector is told the hung call is cancelled', () => seen().filter((l) => l.startsWith('cancelled ')).length > cancelledBefore, 5_000);
  assert.ok(!a.sent.some((m) => m.id === 20), 'a closed proxy call gets no answer');
});

test('cancelling a queued browser call before it starts does not send it upstream or reply', async () => {
  const a = await open('task-a', 'four');
  const fastBefore = seen().filter((l) => l.startsWith('fast ')).length;
  await hang(a, 30);

  const b = await open('task-b', 'four');
  b.onmessage!(call(31, 'fast'));
  b.onmessage!({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 31, reason: 'interrupted' } });

  a.onmessage!({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 30, reason: 'interrupted' } });

  const c = await open('task-c', 'four');
  c.onmessage!(call(32, 'fast'));
  const reply = await until('task-c’s call is answered', () => c.sent.find((m) => m.id === 32), 8_000, { detail: () => JSON.stringify(c.sent) });
  assert.ok(reply.result, JSON.stringify(reply));
  const fastCalls = seen().filter((l) => l.startsWith('fast '));
  assert.equal(fastCalls.length, fastBefore + 1, `cancelled queued call should not run upstream: ${fastCalls.join(', ')}`);
  assert.ok(!b.sent.some((m) => m.id === 31), 'cancelled queued call gets no reply');
});
