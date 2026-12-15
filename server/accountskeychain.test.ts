// Claude Code's login and the saved logins on this computer (accounts.ts readItem, writeItem) with
// TASKDESK_KIT_SECRETS=file, the file store every test uses: read and written in the kit's file store, never with
// macOS's `security`. The only command on the PATH is a fake `security` that notes its calls, so the real one never runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acctkc-'));
const home = path.join(root, 'home');
const bin = path.join(root, 'fakebin');
const calls = path.join(root, 'calls');
const kitHome = path.join(root, 'kit');
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'security'), '#!/bin/sh\necho "$1" >> "$SECURITY_CALLS"\nexit 44\n', { mode: 0o755 });
delete process.env.TASKDESK_MODE;
Object.assign(process.env, {
  HOME: home,
  PATH: bin,
  SECURITY_CALLS: calls,
  TASKDESK_DATA: path.join(root, 'data'),
  TASKDESK_KIT_HOME: kitHome,
  TASKDESK_KIT_SECRETS: 'file',
  TASKDESK_ACCOUNT_USAGE: 'off',
});
// Never the real tool: the fake must be the `security` a shell finds, before anything here can run one.
assert.equal(execFileSync('/bin/sh', ['-c', 'command -v security'], { encoding: 'utf8' }).trim(), path.join(bin, 'security'));
fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'alice@example.com', organizationName: 'Alice' } }));

const accounts = await import('./accounts.ts');
const { keychainRead, keychainWrite } = await import('../kit/lib/secrets.mjs');
const credFile = path.join(home, '.claude', '.credentials.json');
const ran = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []);
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test("with the file store, Claude Code's login is read and written in its file, never with security", async () => {
  // Signed in (~/.claude.json) but no login item yet: the list reads it once.
  assert.deepEqual((await accounts.listAccounts()).map((a) => a.email), ['alice@example.com']);
  assert.equal(accounts.readLive(), null);
  // Expired: the list never asks Anthropic for its usage.
  const login = { claudeAiOauth: { accessToken: 'tok-a', refreshToken: 'ref-a', expiresAt: Date.now() - 1000 } };
  fs.writeFileSync(credFile, JSON.stringify(login));
  assert.deepEqual(accounts.readLive(), login);
  accounts.updateLive((item) => {
    item.mcpOAuth = { 'x|1': { serverUrl: 'https://mcp.example.com/mcp' } };
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(credFile, 'utf8')), { ...login, mcpOAuth: { 'x|1': { serverUrl: 'https://mcp.example.com/mcp' } } });
  assert.deepEqual(ran(), [], 'accounts.ts ran security');
});

test("with the file store, saved logins come from the kit's folder and store: an expired one shows as expired, a due one is renewed", async () => {
  // The index where the kit keeps it (TASKDESK_KIT_HOME), the logins in the kit's store.
  fs.mkdirSync(kitHome, { recursive: true });
  fs.writeFileSync(path.join(kitHome, 'accounts.json'), JSON.stringify({ active: null, accounts: [{ email: 'bob@example.com' }, { email: 'carol@example.com' }] }));
  const past = Date.now() - 1000;
  keychainWrite('taskdesk-accounts', 'bob@example.com', JSON.stringify({ claudeAiOauth: { accessToken: 'tok-b', refreshToken: 'ref-b', expiresAt: past, refreshTokenExpiresAt: past } }));
  keychainWrite('taskdesk-accounts', 'carol@example.com', JSON.stringify({ claudeAiOauth: { accessToken: 'tok-c', refreshToken: 'ref-c', expiresAt: past } }));
  // No network: the token endpoint renews carol's login, every other address answers 404 (no usage numbers).
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    asked.push(String(url));
    const renewed = String(url) === 'https://platform.claude.com/v1/oauth/token';
    return new Response(renewed ? JSON.stringify({ access_token: 'tok-c2', refresh_token: 'ref-c2', expires_in: 3600 }) : '{}', { status: renewed ? 200 : 404 });
  }) as typeof fetch;
  try {
    assert.deepEqual((await accounts.listAccounts()).map((a) => [a.email, a.expired]), [['bob@example.com', true], ['carol@example.com', false]]);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(asked, ['https://platform.claude.com/v1/oauth/token', 'https://api.anthropic.com/api/oauth/usage']);
  assert.equal(JSON.parse(keychainRead('taskdesk-accounts', 'carol@example.com') ?? '{}').claudeAiOauth?.accessToken, 'tok-c2', 'renewed in the kit store');
  assert.deepEqual(ran(), [], 'accounts.ts ran security');
});
