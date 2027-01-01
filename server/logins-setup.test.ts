// scripts/logins-setup.ts: with a Dreamshift vault named "Agents", --item stops before running op or the Keychain helper.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logins-setup-'));
const bin = path.join(dir, 'bin');
const home = path.join(dir, 'home');
const calls = path.join(dir, 'calls.log');
const tokens = path.join(dir, 'logins-tokens.json');
const helper = path.join(dir, 'taskdesk-logins');
const key = path.join(dir, 'server.key');
const cert = path.join(dir, 'server.crt');
fs.mkdirSync(bin);
fs.mkdirSync(home);
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-addext', 'basicConstraints=critical,CA:TRUE'], { stdio: 'ignore' });
fs.writeFileSync(path.join(bin, 'op'), `#!/bin/sh
echo "op $*" >> "$CALLS"
case "$1 $2" in
  "service-account create") echo "ops_${'A'.repeat(80)}";;
  *) echo "[]";;
esac
`, { mode: 0o755 });
fs.writeFileSync(helper, `#!/bin/sh
cat >/dev/null
echo "helper $1" >> "$CALLS"
echo '{"ok":true}'
`, { mode: 0o755 });

const seen: string[] = [];
const srv = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
  seen.push(`${req.method} ${req.url}`);
  const list = req.method === 'GET' && req.url === '/api/site-logins';
  res.writeHead(list ? 200 : 400, { 'content-type': 'application/json' });
  res.end(JSON.stringify(list ? { available: true, person: 'alice', key: null, mac: null, vaults: [{ slug: 'agents', name: 'Agents', manager: 'taskdesk', tier: 'free' }] } : { error: 'No such request.' }));
});
await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));

test('a Dreamshift vault of the same name stops --item before op or the Keychain helper runs', async () => {
  try {
    const origin = `https://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'logins-setup.ts'), '--server', origin, '--item', 'acme:Agents'], {
      cwd: ROOT,
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
        NODE_EXTRA_CA_CERTS: cert,
        TASKDESK_DATA: path.join(dir, 'data'),
        TASKDESK_LOGINS_HELPER: helper,
        TASKDESK_LOGINS_TOKENS: tokens,
        TASKDESK_LOGINS_KEY_FILE: path.join(dir, 'logins-key.json'),
        TASKDESK_REPORT_URL: 'off',
        CALLS: calls,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const status = await new Promise<number | null>((resolve) => child.on('close', resolve));
    assert.equal(status, 1);
    assert.equal(stderr.trim(), '"Agents": a Dreamshift vault already has that name ("Agents"). Rename the vault in 1Password, then run this again. Nothing was made.');
    assert.equal(stdout, '');
    assert.equal(fs.existsSync(calls), false, 'no op or Keychain helper call');
    assert.deepEqual(seen, ['GET /api/site-logins']);
    assert.equal(fs.existsSync(tokens), false);
  } finally {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
