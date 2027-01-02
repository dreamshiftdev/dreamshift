// install.sh's lookup of the signed Website logins helper, its real block run in bash with `curl` stubbed: without an
// answer from GitHub, or while no release has this helper yet, the install goes on with the helper it has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'install.sh'), 'utf8');
const block = sh.slice(sh.indexOf('LOGINS_APP="$HOME/.taskdesk/bin/TaskdeskLogins.app"'), sh.indexOf('# 1b. Updates:'));

const run = (curl) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logins-'));
  try {
    const script = `set -euo pipefail\nok() { echo "ok $1"; }\nwarn() { echo "warn $1"; }\ncurl() { ${curl}; }\nLOGINS_STAMP=abcdefabcdef0000\n${block}\necho went-on`;
    const r = spawnSync('bash', ['--norc', '-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
    return [r.status, r.stdout.trim()];
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
};

test('install.sh goes on when the signed logins helper cannot be looked up', { skip: process.platform === 'win32' ? 'install.sh is the Mac installer' : false }, () => {
  assert.match(block, /LURL=/);
  assert.deepEqual(run('return 6'), [0, 'went-on'], 'GitHub cannot be reached, or its hourly limit is used up');
  assert.deepEqual(run(`echo '{"browser_download_url": "https://example.com/TaskdeskLogins-000000000000-darwin-arm64.zip"}'`), [0, 'went-on'], 'no release has this helper yet');
});
