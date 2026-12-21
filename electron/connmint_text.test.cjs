// Sealed sign-in refresh texts (connmint.cjs refresh): provider errors and scopes keep whole characters at their limits.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { refresh } = require('./connmint.cjs');

const mint = { kind: 'oauth', tokenUrl: 'https://oauth2.example.com/token', clientId: 'cid', refreshToken: 'RT-1' };

test('a provider error and scope keep whole emoji at their limits', async () => {
  const bad = async () => new Response(JSON.stringify({ error: `${'e'.repeat(59)}\u{1F600}tail` }), { status: 400 });
  await assert.rejects(refresh(mint, { fetch: bad, now: 1000 }), (e) => {
    assert.ok(e.message.isWellFormed(), JSON.stringify(e.message));
    assert.ok(e.message.includes('e'.repeat(59)), JSON.stringify(e.message));
    return true;
  });
  const ok = async () => new Response(JSON.stringify({ access_token: 'AT-1', expires_in: 3600, scope: `${'s'.repeat(3999)}\u{1F600}tail` }), { status: 200 });
  const got = await refresh(mint, { fetch: ok, now: 1000 });
  assert.equal(got.scope, 's'.repeat(3999));
});
