// Regression test for #1883: channel tests (Discord, Slack, Telegram) must select the file secret backend
// before loading vault modules so running them on macOS never invokes /usr/bin/security (system Keychain).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHANNEL_TESTS = [
  'server/discord.test.ts',
  'server/slack.test.ts',
  'server/telegram.test.ts',
];

function writeKeychainGuard(dir: string): { guardUrl: string; logPath: string } {
  const guardPath = path.join(dir, 'block-keychain.mjs');
  const logPath = path.join(dir, 'security-calls.log');
  fs.writeFileSync(
    guardPath,
    `
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const logPath = process.env.TD_KEYCHAIN_GUARD_LOG;
const isSecurity = (file) => String(file) === '/usr/bin/security' || String(file) === 'security';

for (const fn of ['execFileSync', 'execFile', 'spawn', 'spawnSync']) {
  const orig = cp[fn];
  cp[fn] = function (file, ...rest) {
    if (isSecurity(file)) {
      fs.appendFileSync(logPath, fn + ':' + String(file) + '\\n');
      throw new Error('Blocked system Keychain invocation in test: ' + String(file));
    }
    return orig.call(this, file, ...rest);
  };
}
syncBuiltinESMExports();
`,
    'utf8',
  );
  return { guardUrl: pathToFileURL(guardPath).href, logPath };
}

function cleanChildEnv(logPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TD_KEYCHAIN_GUARD_LOG: logPath };
  // Strip outer secret-backend and node:test context vars so each child test runs for real on its own config.
  delete env.TASKDESK_KIT_SECRETS;
  delete env.TASKDESK_MODE;
  delete env.NODE_TEST_CONTEXT;
  return env;
}

test('guard catches an unguarded Keychain write on macOS', { skip: process.platform !== 'darwin' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kc-selfcheck-'));
  const { guardUrl, logPath } = writeKeychainGuard(tmp);
  const env = cleanChildEnv(logPath);
  env.TASKDESK_SECRETS_DIR = path.join(tmp, 'secrets');

  try {
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            '--import',
            guardUrl,
            '-e',
            "import('./server/tokenstore.ts').then((ts) => ts.writeLoginToken('', 'keys', ['ops', 'a'.repeat(48)].join('_')));",
          ],
          { cwd: process.cwd(), env, encoding: 'utf8', stdio: 'pipe', timeout: 20_000 },
        ),
      /Keychain refused the vault key/,
    );
    assert.ok(fs.existsSync(logPath), 'Guard should record the blocked /usr/bin/security call');
    assert.match(fs.readFileSync(logPath, 'utf8'), /execFileSync:\/usr\/bin\/security/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('channel tests keep vault keys in temporary file storage and never invoke /usr/bin/security', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kc-guard-'));
  const { guardUrl, logPath } = writeKeychainGuard(tmp);
  const env = cleanChildEnv(logPath);

  try {
    for (const file of CHANNEL_TESTS) {
      const out = execFileSync(
        process.execPath,
        ['--import', guardUrl, '--test', '--test-force-exit', '--test-reporter=tap', file],
        { cwd: process.cwd(), env, encoding: 'utf8', timeout: 60_000 },
      );
      assert.match(out, /# pass [1-9]/, `${file} must actually run and pass tests`);
      assert.match(out, /# fail 0\b/, `${file} must have zero failures`);
    }
    assert.equal(
      fs.existsSync(logPath),
      false,
      'Channel tests must not invoke /usr/bin/security',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
