// A service whose token endpoint takes the client secret only as HTTP Basic (Zoom: `client_secret_basic` alone in its
// metadata): the sign-in, its renewal and the renewal on an approving device all send it that way.
// Temp HOME / TASKDESK_KIT_HOME, file key store, fake fetch (no network).
// Run: node --test test/gateway-basic-auth.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gwbasic-')))
Object.assign(process.env, { HOME: root, TASKDESK_KIT_HOME: root, TASKDESK_KIT_SECRETS: 'file' })
const c = { type: 'http', url: 'https://mcp.example.com/mcp', oauthClient: { id: 'app', secret: '${APP_SECRET}' } }
fs.writeFileSync(path.join(root, 'secrets.json'), JSON.stringify({ taskdesk: { APP_SECRET: 's:1' } }), { mode: 0o600 })
fs.writeFileSync(path.join(root, 'connectors.json'), JSON.stringify({ connectors: { svc: c } }))
const gw = await import('../lib/gateway.mjs')
const { mintOf } = await import('../lib/credseal.mjs')
const { refresh } = createRequire(import.meta.url)('../../electron/connmint.cjs')

const f = async (url, init = {}) => {
  const p = new URL(String(url)).pathname
  if (p.startsWith('/.well-known/oauth-authorization-server'))
    return Response.json({ authorization_endpoint: 'https://mcp.example.com/authorize', token_endpoint: 'https://mcp.example.com/token', token_endpoint_auth_methods_supported: ['client_secret_basic'] })
  if (p !== '/token') return new Response('', { status: 404 })
  const ok = init.headers.authorization === `Basic ${btoa('app:s%3A1')}` && !new URLSearchParams(String(init.body)).has('client_secret')
  return ok ? Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }) : Response.json({ error: 'invalid_client' }, { status: 400 })
}

test('a client_secret_basic service: sign-in, renewal and an approving device send the secret in the header', async () => {
  const s = await gw.startLogin('svc', { f })
  await gw.finishLogin(`${s.redirectUri}?code=c&state=${s.state}`, { f })
  assert.equal(await gw.accessToken(gw.storeAt(root, 'alice'), 'svc', c, { force: true, f }), 'at')
  const mint = mintOf(c, { logins: gw.loadLogins().svc }, { secret: () => 's:1' })
  assert.equal((await refresh(mint, { fetch: f })).accessToken, 'at')
})
