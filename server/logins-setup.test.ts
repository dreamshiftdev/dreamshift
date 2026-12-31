// scripts/logins-setup.ts: it stops before making a service account or writing the Keychain when a vault would use
// the id of a Dreamshift vault, and does so for every tier and for the other password managers.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'logins-setup.ts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logins-setup-'));
const bin = path.join(dir, 'bin');
const home = path.join(dir, 'home');
const tokensFile = path.join(dir, 'logins-tokens.json');
const callsFile = path.join(dir, 'calls.log');
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(home, { recursive: true });

const keyFile = path.join(dir, 'server.key');
const certFile = path.join(dir, 'server.crt');
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-addext', 'basicConstraints=critical,CA:TRUE'], { stdio: 'ignore' });

fs.writeFileSync(
  path.join(bin, 'op'),
  `#!/bin/sh
echo "op $*" >> "$CALLS"
case "$1 $2" in
  "service-account create") echo "ops_${'A'.repeat(80)}";;
  *) echo "[]";;
esac
`,
  { mode: 0o755 },
);
const helperFile = path.join(dir, 'taskdesk-logins');
fs.writeFileSync(
  helperFile,
  `#!/bin/sh
cat >/dev/null
echo "helper $1" >> "$CALLS"
echo '{"ok":true}'
`,
  { mode: 0o755 },
);

type Vault = { slug: string; name: string; manager: string; tier: string };
let activeVaults: Vault[] = [];
let requests: string[] = [];

const srv = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, (req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url ?? '/', 'https://127.0.0.1');
    requests.push(`${req.method} ${url.pathname}`);
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.pathname === '/api/site-logins') return reply(200, { available: true, person: 'alice', key: null, mac: null, vaults: activeVaults });
    if (req.method === 'POST' && url.pathname === '/api/site-logins/remove') return reply(400, { error: 'Delete this vault in Settings › Passwords and keys.' });
    if (req.method === 'POST' && url.pathname === '/api/site-logins/vault') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { name?: string; tier?: string };
      return reply(200, { vault: { name: body.name, tier: body.tier, items: 0, cards: 0 } });
    }
    if (req.method === 'POST' && url.pathname === '/api/site-logins/index') return reply(200, { vault: { name: 'Agents', items: 0, cards: 0 } });
    reply(404, { error: 'Not found' });
  });
});
await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
const origin = `https://127.0.0.1:${(srv.address() as AddressInfo).port}`;
after(async () => {
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

type Run = { status: number | null; stdout: string; stderr: string; calls: string[]; requests: string[]; tokens: boolean };
function run(args: string[], vaults: Vault[]): Promise<Run> {
  activeVaults = vaults;
  requests = [];
  for (const f of [callsFile, tokensFile]) fs.rmSync(f, { force: true });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, '--server', origin, ...args], {
      cwd: ROOT,
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
        NODE_EXTRA_CA_CERTS: certFile,
        TASKDESK_DATA: path.join(dir, 'data'),
        TASKDESK_LOGINS_HELPER: helperFile,
        TASKDESK_LOGINS_TOKENS: tokensFile,
        TASKDESK_LOGINS_KEY_FILE: path.join(dir, 'logins-key.json'),
        CALLS: callsFile,
        TASKDESK_REPORT_URL: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => {
      const calls = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean) : [];
      resolve({ status, stdout, stderr, calls, requests: [...requests], tokens: fs.existsSync(tokensFile) });
    });
  });
}

const clash = (vault: string, own: string, manager = '1Password') => `"${vault}": a Dreamshift vault already has that name ("${own}"). Rename the vault in ${manager}, then run this again. Nothing was made.`;
const agents: Vault[] = [{ slug: 'agents', name: 'Agents', manager: 'taskdesk', tier: 'free' }];

test('a Dreamshift vault of the same name stops every setup before op or the Keychain', async () => {
  for (const args of [
    ['--item', 'acme:Agents'],
    ['--free', 'acme:Agents'],
    ['--request', 'acme:Agents'],
    ['--reindex', '--free', 'acme:Agents'],
    ['--phone', '--item', 'acme:Agents'],
  ]) {
    const r = await run(args, agents);
    const at = args.join(' ');
    assert.equal(r.status, 1, at);
    assert.equal(r.stderr.trim(), clash('Agents', 'Agents'), at);
    assert.equal(r.stdout, '', at);
    assert.deepEqual(r.calls, [], at);
    assert.deepEqual(r.requests, ['GET /api/site-logins'], at);
    assert.equal(r.tokens, false, at);
  }
});

test('a renamed Dreamshift vault is still matched by its id and shown by its current name', async () => {
  const r = await run(['--item', 'acme:Agents'], [{ slug: 'agents', name: 'Team Agents', manager: 'taskdesk', tier: 'free' }]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), clash('Agents', 'Team Agents'));
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.requests, ['GET /api/site-logins']);
});

test('Bitwarden and KeePassXC vaults stop before asking for their secrets', async () => {
  for (const [manager, label, target] of [
    ['bitwarden', 'Bitwarden', 'vault.bitwarden.com:Agents'],
    ['keepassxc', 'KeePassXC', '/srv/keepass/agents.kdbx:Agents'],
  ]) {
    const r = await run(['--manager', manager, '--free', target], agents);
    assert.equal(r.status, 1, manager);
    assert.equal(r.stderr.trim(), clash('Agents', 'Agents', label), manager);
    assert.equal(r.stdout, '', manager);
    assert.deepEqual(r.calls, [], manager);
    assert.deepEqual(r.requests, ['GET /api/site-logins'], manager);
  }
});

test('a connected vault of the same name is not a Dreamshift vault and still sets up as before', async () => {
  const r = await run(['--free', 'acme:Agents'], [{ slug: 'agents', name: 'Agents', manager: 'onepassword', tier: 'free' }]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Done\./);
  assert.ok(r.calls.some((c) => c.startsWith('op service-account create ')), r.calls.join('\n'));
  assert.ok(r.requests.includes('POST /api/site-logins/vault'), r.requests.join('\n'));
});

test('a vault with another name still sets up as before', async () => {
  const r = await run(['--item', 'acme:Work'], agents);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Done\./);
  assert.equal(r.calls.filter((c) => c.startsWith('op service-account create ')).length, 1);
  assert.deepEqual(r.calls.filter((c) => c.startsWith('helper ')), ['helper token-put']);
  assert.equal(r.calls.length, 2, r.calls.join('\n'));
  assert.deepEqual(JSON.parse(fs.readFileSync(tokensFile, 'utf8')).vaults.map((v: { name: string }) => v.name), ['Work']);
});
