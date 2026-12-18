// The Codex token broker: a teammate's Codex gets the owner's access token, renewed through the owner's own login,
// and never runs on a copy of the login.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-codextokens-'));
const { sharedCodexAuth, ensureNoCopy, copyMade, resetCodexTokens, EXPIRY_MARGIN_MS } = await import('./codextokens.ts');
const { tokenRefreshAnswer, isTokenRefresh, loginParams } = await import('./codexauth.ts');

const p = { id: 'codex', kind: 'codex' as const };
const HOUR = 3_600_000;

function deps(start: { token: string; exp: number | null } | null) {
  let now = 1_000_000_000_000;
  let file = start;
  const calls = { read: 0, renew: 0 };
  return {
    calls,
    tick: (ms: number) => (now += ms),
    setFile: (f: typeof file) => (file = f),
    d: {
      now: () => now,
      read: async () => (calls.read++, file ? { accessToken: file.token, chatgptAccountId: 'acct', chatgptPlanType: 'plus', exp: file.exp } : null),
      renew: async () => {
        calls.renew++;
        if (!file) return false;
        file = { token: `${file.token}+`, exp: now + 10 * 24 * HOUR };
        return true;
      },
    },
  };
}

test('tokens: the owner\'s current token, read as the owner and kept a while; no renewal while it is valid', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  assert.deepEqual(await auth.tokens(), { accessToken: 'a', chatgptAccountId: 'acct', chatgptPlanType: 'plus' });
  await auth.tokens();
  assert.equal(t.calls.read, 1, 'cached');
  t.tick(11 * 60_000);
  await auth.tokens();
  assert.equal(t.calls.read, 2, 'read again after the cache time: the owner\'s own Codex may have renewed it');
  assert.equal(t.calls.renew, 0);
});

test('tokens: a token about to expire is renewed through the owner\'s login first', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + EXPIRY_MARGIN_MS - 1 });
  const got = await sharedCodexAuth(p, 'alice', t.d).tokens();
  assert.equal(got.accessToken, 'a+');
  assert.equal(t.calls.renew, 1);
});

test('refresh: Codex asks for a new token; several requests at once renew the login only once', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  assert.equal((await auth.refresh()).accessToken, 'a+');
  t.tick(10_000);
  assert.equal((await auth.refresh()).accessToken, 'a+', 'within a minute: read again, no second renewal');
  assert.equal(t.calls.renew, 1);
  t.tick(60_000);
  assert.equal((await auth.refresh()).accessToken, 'a++');
  assert.equal(t.calls.renew, 2);
});

test('a login that is gone fails with words for the person, never a token', async () => {
  resetCodexTokens();
  const t = deps(null);
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await assert.rejects(auth.tokens(), /sign in to ChatGPT again/);
  await assert.rejects(auth.refresh(), /sign in to ChatGPT again/);
  const answer = await tokenRefreshAnswer({ id: 7, method: 'account/chatgptAuthTokens/refresh' }, auth);
  assert.equal(answer.id, 7);
  assert.equal(answer.error?.code, -32000);
  assert.equal(answer.result, undefined);
});

test('the answer to Codex\'s request and the login params leave out a missing plan', async () => {
  assert.ok(isTokenRefresh({ id: 1, method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized' } }));
  assert.ok(!isTokenRefresh({ method: 'account/chatgptAuthTokens/refresh' }), 'a notification needs no answer');
  assert.ok(!isTokenRefresh({ id: 1, method: 'item/commandExecution/requestApproval' }));
  const auth = { tokens: async () => ({ accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: null }), refresh: async () => ({ accessToken: 'y', chatgptAccountId: 'a', chatgptPlanType: null }) };
  assert.deepEqual(await tokenRefreshAnswer({ id: 'r', method: 'account/chatgptAuthTokens/refresh' }, auth), { id: 'r', result: { accessToken: 'y', chatgptAccountId: 'a' } });
  assert.deepEqual(loginParams({ accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: 'pro' }), { type: 'chatgptAuthTokens', accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: 'pro' });
});

test('ensureNoCopy: removes an old copy once per folder, again after exec copied it, and refuses when it stays', async () => {
  resetCodexTokens();
  const dropped: string[] = [];
  const drop = async (person: string, folder: string) => (dropped.push(`${person}/${folder}`), true);
  await ensureNoCopy('bob', 'shared-td-alice', drop);
  await ensureNoCopy('bob', 'shared-td-alice', drop);
  assert.deepEqual(dropped, ['bob/shared-td-alice']);
  copyMade('bob', 'shared-td-alice');
  await ensureNoCopy('bob', 'shared-td-alice', drop);
  assert.equal(dropped.length, 2);
  await assert.rejects(ensureNoCopy('bob', 'shared-td-carol', async () => false), /old copy/);
  await assert.rejects(ensureNoCopy('bob', 'shared-td-carol', async () => false), /old copy/, 'not remembered as clean');
});
