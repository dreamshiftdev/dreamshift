// Codex signed out on an SSH place (codexAwayFor and codexSignedOutThere in runner.ts): the app-server there answers
// a turn with 401, and the chat must stay on Codex with that place's setup error, never move to another subscription.
// The fake `ssh` and the setup up to the place come from codexssh.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

// A short folder: the sockets below it must fit a unix socket path (104 bytes on macOS, whose os.tmpdir() is long).
const dir = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'td-codex-ssh-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
const bin = path.join(dir, 'bin');
const remoteBin = path.join(dir, '.local', 'bin');
for (const d of [data, log, work, bin, remoteBin]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
delete process.env.TASKDESK_MODE;

// The service's port: nothing may reach it from the place (the forward goes to the turn's own socket).
const hits: string[] = [];
const port = http.createServer((req, res) => {
  hits.push(req.url ?? '');
  res.writeHead(500).end();
});
await new Promise<void>((r) => port.listen(0, '127.0.0.1', () => r()));
process.env.TASKDESK_PORT = String((port.address() as { port: number }).port);

// The fake ssh: options up to the host, then the script. `-R <socket there>:<socket here>` becomes a unix socket that
// proxies to the one here (like sshd's streamlocal forward). The script runs with bash, stdio passed through.
fs.writeFileSync(
  path.join(bin, 'ssh'),
  `#!${process.execPath}
const net = require('node:net');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const a = process.argv.slice(2);
let i = 0, fwd = null;
while (i < a.length && a[i].startsWith('-')) {
  if (a[i] === '-R') fwd = a[i + 1];
  i += ['-o', '-R'].includes(a[i]) ? 2 : 1;
}
const host = a[i], script = a[i + 1];
fs.appendFileSync(${JSON.stringify(path.join(log, 'ssh'))}, host + ' ' + (fwd ? 'R ' : '') + script.slice(0, 60) + '\\n');
let srv = null;
if (fwd) {
  const m = /^(.*):(\\/.*)$/.exec(fwd);
  if (!m) { console.error('ssh: only a socket-to-socket forward here: ' + fwd); process.exit(255); }
  srv = net.createServer((c) => { const u = net.connect(m[2]); c.pipe(u); u.pipe(c); c.on('error', () => {}); u.on('error', () => {}); });
  srv.listen(m[1]);
}
const go = () => {
  const c = spawn('bash', ['-c', script], { stdio: 'inherit' });
  c.on('exit', (code) => { if (srv) srv.close(); process.exit(code ?? 1); });
};
srv ? srv.on('listening', go) : go();
`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}:${path.dirname(process.execPath)}:${process.env.PATH}`;
process.env.TASKDESK_CODEX_TRANSPORT = 'appserver';
// A fake app-server there: every turn answers Codex 0.177.1's recorded 401 (fixtures/codex-appserver/signedout.jsonl).
fs.writeFileSync(
  path.join(remoteBin, 'codex'),
  `#!${process.execPath}
const readline = require('node:readline');
const a = process.argv.slice(2);
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
if (a[0] !== 'app-server') { readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id !== undefined) out({ id: m.id, error: { code: -1, message: 'fake' } }); }); return; }
const error = { message: 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } } };
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return out({ id: m.id, result: { userAgent: 'codex_cli_rs/0.178.0 (Linux; x86_64)' } });
  if (m.method === 'thread/start' || m.method === 'thread/resume') return out({ id: m.id, result: { thread: { id: 'thread-there' } } });
  if (m.method === 'turn/start') {
    out({ id: m.id, result: { turn: { id: 't1' } } });
    out({ method: 'turn/started', params: { threadId: 'thread-there', turn: { id: 't1' } } });
    return out({ method: 'turn/completed', params: { threadId: 'thread-there', turn: { id: 't1', status: 'failed', error } } });
  }
  if (m.id !== undefined) out({ id: m.id, error: { code: -1, message: 'fake ' + m.method } });
});
process.stdin.on('end', () => process.exit(0));
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] }]));
fs.writeFileSync(path.join(data, 'places.json'), JSON.stringify([{ id: 'box', name: 'Box', ssh: 'box.example.com', home: dir }]));
// Claude is signed in here too: a second subscription the chat could move to.
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'sam@example.com', organizationName: 'x', planDisplayName: 'Max' } }));
const store = await import('./store.ts');
const { send } = await import('./runner.ts');
const { setMcpDispatch } = await import('./mcpdispatch.ts');
setMcpDispatch(async (_t, _c, body) => ({ jsonrpc: '2.0', id: (body as { id: number }).id, result: { tools: [] } }));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('Codex signed out on an SSH place: the chat stays on Codex and says to sign in there', async () => {
  const t = store.createTask({ prompt: 'fix it', cwd: work, model: '', provider: 'codex', place: 'box' });
  void send(t.id, 'hello', 'continue', 'person');
  await until('settled', () => store.getEvents(t.id).some((e) => e.kind === 'error' || (e.kind === 'activity' && /Moved from/.test(e.text))), 30_000, {
    detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text?.slice(0, 160)])),
  });
  assert.equal(store.getTask(t.id)?.provider, 'codex');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'error' && /Codex is not signed in on Box/.test(e.text)));
});
