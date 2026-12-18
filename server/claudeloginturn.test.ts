// A turn on a full login (claudelogin.ts): the owner's session gets CLAUDE_CODE_OAUTH_SCOPES as plain env (so Claude
// Code loads their claude.ai connectors) and the access token only as a secret on stdin, never on the command line.
import { test } from 'node:test';
import { until } from './testuntil.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cai-turn-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_') && k !== 'TASKDESK_ACCOUNT_USAGE') delete process.env[k];
// The wrapper records its argv and the secrets on stdin, then ends (the turn fails; only the start counts here).
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash\nprintf '%s\\n' "$@" >> '${log}/argv'\nn=0; for a in "$@"; do [ "$prev" = --secrets ] && n=$a; prev=$a; done\nfor i in $(seq 1 $n); do IFS= read -r l; echo "$l" >> '${log}/secrets'; done\nif [ -f '${log}/auth-error' ]; then\n  echo '{"type":"assistant","message":{"id":"m1","type":"message","role":"assistant","model":"x","content":[{"type":"text","text":"OAuth authentication is currently not allowed"}],"stop_reason":null,"usage":{}},"parent_tool_use_id":null,"session_id":"s1","uuid":"u1"}'\nfi\nexit 1\n`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: id === 'sam', git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam'), person('kim')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify({ accounts: [{ id: 'kim-example-com', label: 'KIM_EXAMPLE_COM', email: 'kim@example.com', plan: '', org: '', owner: 'kim', sharedWith: [], full: true }] }));
const tok = await import('./tokenstore.ts');
const access = `sk-ant-oat01-${'k'.repeat(40)}`;
tok.writeFullLogin('kim-example-com', access, { refreshToken: 'rt-kim', expiresAt: Date.now() + 8 * 3600_000, scopes: ['user:inference', 'user:mcp_servers'] });

const store = await import('./store.ts');
const login = await import('./claudelogin.ts');
const accounts = await import('./accounts.ts');
const { send } = await import('./runner.ts');

test('the owner\'s turn: scopes as env, the token only on stdin', async () => {
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'kim', createdBy: { kind: 'person', person: 'kim' } });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'kim' });
  await until('the wrapper started', () => fs.existsSync(path.join(log, 'argv')));
  const argv = fs.readFileSync(path.join(log, 'argv'), 'utf8');
  assert.match(argv, /^CLAUDE_CODE_OAUTH_SCOPES=user:inference user:mcp_servers$/m);
  assert.ok(!argv.includes(access), 'never the token on the command line');
  assert.match(fs.readFileSync(path.join(log, 'secrets'), 'utf8'), new RegExp(`^CLAUDE_CODE_OAUTH_TOKEN=${access}$`, 'm'));
  assert.equal(store.getTask(task.id)!.account, 'kim-example-com');
});

test('a task with followers (a Bot\'s team, a teammate) gets the token but no scopes', async () => {
  fs.rmSync(path.join(log, 'argv'), { force: true });
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'kim', createdBy: { kind: 'person', person: 'kim' } });
  store.updateTask(task.id, { followers: ['sam'] });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'kim' });
  await until('the wrapper started', () => fs.existsSync(path.join(log, 'argv')));
  const argv = fs.readFileSync(path.join(log, 'argv'), 'utf8');
  assert.doesNotMatch(argv, /CLAUDE_CODE_OAUTH_SCOPES/);
});

test('full-login auth error while OAuth refresh succeeds: renews once with fresh token, then stops without looping', async () => {
  fs.rmSync(path.join(log, 'secrets'), { force: true });
  fs.writeFileSync(path.join(log, 'auth-error'), '');
  const renewed = `sk-ant-oat01-${'r'.repeat(40)}`;
  let refreshHits = 0;
  login._setLoginFetch((async () => {
    refreshHits++;
    return new Response(
      JSON.stringify({ access_token: renewed, refresh_token: `rt-kim-${refreshHits}`, expires_in: 8 * 3600, scope: 'user:inference user:mcp_servers' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch);

  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'kim', createdBy: { kind: 'person', person: 'kim' } });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'kim' });

  const lines = fs.readFileSync(path.join(log, 'secrets'), 'utf8').trim().split('\n').filter((l) => l.startsWith('CLAUDE_CODE_OAUTH_TOKEN='));
  assert.equal(lines.length, 2, 'runs once with initial token, retries once with renewed token, then stops');
  assert.equal(lines[0], `CLAUDE_CODE_OAUTH_TOKEN=${access}`);
  assert.equal(lines[1], `CLAUDE_CODE_OAUTH_TOKEN=${renewed}`, 'retry uses the renewed token, never the stale token');
  assert.equal(refreshHits, 1, 'refreshes only once');
  assert.equal(store.getTask(task.id)!.pending, 'limit');
  assert.ok((accounts.accountByKeyMp('kim-example-com')?.rejected ?? 0) > 0, 'account marked rejected after renewed token also failed');
  const act = store.getEvents(task.id).find((e) => e.kind === 'activity' && e.act === 'account');
  assert.ok(act?.kind === 'activity');
  assert.equal(act.text, 'Login renewed for kim@example.com: OAuth authentication is currently not allowed');
});
