// cleanEnv: what agent sessions, terminals and their commands inherit from the service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AGENT_ENV_SKIP, agentEnv, cleanEnv, parseAgentEnv } from './env.ts';
import { isServer } from './mode.ts';

test('sessions and terminals never get the service sockets', () => {
  const saved = { ...process.env };
  try {
    process.env.TASKDESK_SOCKET = '/tmp/td-env-test/http.sock';
    process.env.TASKDESK_ADMIN_SOCKET = '/tmp/td-env-test/admin.sock';
    process.env.TASKDESK_SECRET_X = 'secret';
    process.env.TASKDESK_SOCKETS = '1';
    process.env.TASKDESK_DATA_HINT = 'kept';
    const env = cleanEnv({ TERM: 'xterm' });
    assert.equal(env.TASKDESK_SOCKET, undefined);
    assert.equal(env.TASKDESK_ADMIN_SOCKET, undefined);
    assert.equal(env.TASKDESK_SECRET_X, undefined);
    // Only the exact names go; other TASKDESK_ variables stay as before.
    assert.equal(env.TASKDESK_SOCKETS, '1');
    assert.equal(env.TASKDESK_DATA_HINT, 'kept');
    assert.equal(env.TERM, 'xterm');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test("a Mac without Apple's Command Line Tools: the git wrappers' folder stays before /usr/bin for sessions and terminals", { skip: isServer() && 'a Mac only path (a server puts /usr/bin first)' }, () => {
  const saved = process.env.PATH;
  try {
    const shims = '/Users/x/.taskdesk/bin-shims';
    // As server/cltshim.ts leaves it at the service's start (the desktop app's PATH, kit/lib/cltshim.mjs pathWithShims).
    process.env.PATH = `/app/runtime/bin:/Users/x/.local/bin:/opt/homebrew/bin:/usr/local/bin:${shims}:/usr/bin:/bin`;
    const parts = cleanEnv().PATH.split(':');
    assert.ok(parts.includes(shims));
    assert.ok(parts.indexOf(shims) < parts.indexOf('/usr/bin'));
    // A git of the person's own (Homebrew) is still found first.
    assert.ok(parts.indexOf('/opt/homebrew/bin') < parts.indexOf(shims));
  } finally {
    process.env.PATH = saved;
  }
});

// The agent environment (/etc/taskdesk-agent-env on a server): every session of every engine gets it.
const AGENT_ENV_TEXT = [
  '# limits for test runners',
  '',
  'VITEST_MAX_WORKERS=3',
  'JOBS="2"',
  "QUOTED='a b'",
  'WITH_EQ=a=b',
  'EMPTY=',
  'CRLF=1\r',
  '  # indented comment',
  'PATH=/evil', 'HOME=/x', 'LD_PRELOAD=/x.so', 'TASKDESK_TASK=x', 'BASH_ENV=/x', 'GH_TOKEN=t', 'ANTHROPIC_API_KEY=k',
  'SHELLOPTS=xtrace', 'BASHOPTS=x', 'PS4=x', 'BASH_XTRACEFD=2', 'GEMINI_API_KEY=k', 'SOME_SECRET=s', 'DB_PASSWORD=p',
  'lower=x', 'BAD-NAME=x', 'NOEQUALS', `LONG=${'x'.repeat(1025)}`,
].join('\n');
const AGENT_WANT = { VITEST_MAX_WORKERS: '3', JOBS: '2', QUOTED: 'a b', WITH_EQ: 'a=b', EMPTY: '', CRLF: '1' };

test('parseAgentEnv: K=V lines, comments and quotes, never the session\'s own names or keys', () => {
  assert.deepEqual(parseAgentEnv(AGENT_ENV_TEXT), AGENT_WANT);
  assert.equal(Object.keys(parseAgentEnv(Array.from({ length: 80 }, (_, i) => `V${i}=1`).join('\n'))).length, 64, 'at most 64 lines');
});

test('cleanEnv gives every session the agent environment (TASKDESK_AGENT_ENV_FILE), read again after a change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-env-'));
  const file = path.join(dir, 'agent-env');
  const saved = { ...process.env };
  try {
    for (const k of Object.keys(AGENT_WANT)) delete process.env[k];
    process.env.TASKDESK_AGENT_ENV_FILE = file;
    assert.equal(cleanEnv().VITEST_MAX_WORKERS, undefined, 'no file: nothing');
    fs.writeFileSync(file, AGENT_ENV_TEXT);
    const env = cleanEnv();
    for (const [k, v] of Object.entries(AGENT_WANT)) assert.equal(env[k], v, k);
    assert.ok(!env.PATH.includes('/evil'));
    assert.equal(env.LD_PRELOAD, undefined);
    assert.equal(cleanEnv({ VITEST_MAX_WORKERS: '1' }).VITEST_MAX_WORKERS, '1', 'a session\'s own value wins');
    fs.writeFileSync(file, 'VITEST_MAX_WORKERS=2\n');
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(agentEnv(file).VITEST_MAX_WORKERS, '2');
  } finally {
    process.env = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the wrapper (deploy/taskdesk-as): the same agent environment for every mode, and every unit below the service', () => {
  const src = fs.readFileSync(new URL('../deploy/taskdesk-as', import.meta.url), 'utf8');
  const skip = /^AGENT_ENV_SKIP='(.*)'$/m.exec(src)?.[1];
  const fn = /^read_agent_env\(\) \{\n[\s\S]*?\n\}$/m.exec(src)?.[0];
  assert.ok(skip && fn, 'AGENT_ENV_SKIP / read_agent_env not found');
  assert.equal(skip, AGENT_ENV_SKIP.source, 'the wrapper skips the same names as server/env.ts');
  assert.match(src, /^AGENT_ENV=\/etc\/taskdesk-agent-env$/m);
  // Both systemd-run units (incognito and every other mode) get the env and the shared slice below the service.
  assert.equal(src.match(/run\+=\("\$\{agent_extra\[@\]\}"/g)?.length, 2);
  assert.equal(src.match(/"\$\{AGENT_PRIORITY\[@\]\}"/g)?.length, 2);
  assert.match(src, /^AGENT_PRIORITY=\(-p Slice=taskdesk-agents\.slice -p Nice=10\)$/m);
  assert.match(fs.readFileSync(new URL('../deploy/taskdesk-agents.slice', import.meta.url), 'utf8'), /^\[Slice\]\nCPUWeight=25$/m);
  assert.match(fs.readFileSync(new URL('../scripts/install-server.sh', import.meta.url), 'utf8'), /deploy\/taskdesk-agents\.slice" \/etc\/systemd\/system\/taskdesk-agents\.slice/);
  // The wrapper's own variables come after the file's (with -E the last one wins): per engine, the box's, the service's.
  assert.ok(src.indexOf('run+=("${agent_extra[@]}")') < src.indexOf('"XDG_RUNTIME_DIR=/run/user/$uid" -E "DOCKER_HOST=unix:///run/user/$uid/docker.sock" "${agent_env[@]}")'));
  assert.match(src, /run\+=\("\$\{agent_extra\[@\]\}" -E HOME=\/home\/user [^\n]*\n[^\n]*DISABLE_AUTOUPDATER=1 "\$\{envs\[@\]\}"\)/);
  assert.match(src, /^read_agent_env "\$AGENT_ENV" 0$/m);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-env-wrapper-'));
  const file = path.join(dir, 'agent-env');
  const uid = String(process.getuid?.() ?? 0);
  const read = (owner = uid) => {
    const script = `AGENT_ENV_SKIP='${skip}'\n${fn}\nread_agent_env "$1" "$2"\nprintf '%s\\0' "\${agent_extra[@]}"`;
    const r = spawnSync('/bin/bash', ['-c', script, 'wrapper', file, owner], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
    assert.equal(r.status, 0, r.stderr);
    const pairs = r.stdout.split('\0').filter(Boolean);
    const env: Record<string, string> = {};
    for (let i = 0; i < pairs.length; i += 2) {
      assert.equal(pairs[i], '-E');
      const kv = pairs[i + 1];
      env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1);
    }
    return { env, stderr: r.stderr };
  };
  try {
    assert.deepEqual(read().env, {}, 'no file: nothing');
    fs.writeFileSync(file, AGENT_ENV_TEXT, { mode: 0o644 });
    fs.chmodSync(file, 0o644);
    assert.deepEqual(read().env, parseAgentEnv(AGENT_ENV_TEXT), 'the same pairs as parseAgentEnv');
    assert.match(read().stderr, /skipped line 10 /);
    assert.ok(!read().stderr.includes('/evil'), 'a skipped line\'s value never goes to the log');
    assert.deepEqual(read('12345').env, {}, 'a file of another owner is ignored');
    fs.chmodSync(file, 0o664);
    assert.deepEqual(read().env, {}, 'a file others may write is ignored');
    assert.match(read().stderr, /is ignored/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
