// Gateway OAuth registrations the service has dropped (lib/gateway.mjs): an `invalid_client` at renewal or at the
// token exchange forgets the saved registered client, so the next sign-in registers a new one. An own OAuth app stays.
// Temp HOME / TASKDESK_KIT_HOME, file store, fake service (no network).
// Run: node --test test/gateway-invalid-client.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gwinvalidclient-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const KIT = path.join(root, '.config', 'taskdesk')
fs.mkdirSync(KIT, { recursive: true })
Object.assign(process.env, { HOME: root, TASKDESK_KIT_HOME: KIT, TASKDESK_KIT_SECRETS: 'file' })
fs.writeFileSync(path.join(KIT, 'secrets.json'), JSON.stringify({ taskdesk: {} }), { mode: 0o600 })
fs.writeFileSync(
  path.join(KIT, 'connectors.json'),
  JSON.stringify({ connectors: { svc: { type: 'http', url: 'https://mcp.svc.example.com/mcp' } } }),
)
const gw = await import('../lib/gateway.mjs')

beforeEach(() => {
  for (const file of ['gateway-logins.json', 'gateway-pending.json']) fs.rmSync(path.join(KIT, file), { force: true })
  fs.writeFileSync(
    path.join(KIT, 'connectors.json'),
    JSON.stringify({ connectors: { svc: { type: 'http', url: 'https://mcp.svc.example.com/mcp' } } }),
  )
  fs.writeFileSync(path.join(KIT, 'secrets.json'), JSON.stringify({ taskdesk: {} }), { mode: 0o600 })
})

const REDIRECT = 'https://taskdesk.example.com/oauth/cb/alice/svc'
const loginsFile = () => path.join(KIT, 'gateway-logins.json')
const savedLogin = () => JSON.parse(fs.readFileSync(loginsFile(), 'utf8')).svc

let active
let registrations = 0
const j = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const f = async (url, init = {}) => {
  const u = new URL(String(url))
  const p = u.pathname
  if (p.startsWith('/.well-known/oauth-protected-resource'))
    return j({ resource: 'https://mcp.svc.example.com/mcp', authorization_servers: ['https://auth.svc.example.com'] })
  if (p.startsWith('/.well-known/oauth-authorization-server'))
    return j({
      issuer: 'https://auth.svc.example.com',
      authorization_endpoint: 'https://auth.svc.example.com/authorize',
      token_endpoint: 'https://auth.svc.example.com/token',
      registration_endpoint: 'https://auth.svc.example.com/register',
    })
  if (p === '/register' && init.method === 'POST') {
    registrations++
    active = { id: `client-${registrations}`, secret: `secret-${registrations}` }
    return j({ client_id: active.id, client_secret: active.secret })
  }
  if (p === '/token' && init.method === 'POST') {
    const body = Object.fromEntries(new URLSearchParams(String(init.body)))
    if (!active || body.client_id !== active.id || body.client_secret !== active.secret)
      return j({ error: 'invalid_client' }, 401)
    if (body.grant_type === 'authorization_code')
      return j({ access_token: `at-${active.id}`, refresh_token: `rt-${active.id}`, expires_in: 3600 })
    return j({ access_token: `at-${active.id}-renewed`, refresh_token: `rt-${active.id}-renewed`, expires_in: 3600 })
  }
  return j({}, 404)
}

const signIn = async () => {
  const s = await gw.startLogin('svc', { redirect: REDIRECT, f })
  await gw.finishLogin(`${s.redirectUri}?code=code-${Date.now()}&state=${s.state}`, { f })
  return s
}

test('a client the service forgot is dropped after a failed renewal, and the next sign-in registers again', async () => {
  active = undefined
  registrations = 0
  await signIn()
  assert.equal(savedLogin().clientId, 'client-1')
  assert.equal(savedLogin().clientSecret, 'secret-1')

  // The service expires or deletes the registration: the renewal gets invalid_client.
  active = undefined
  const store = gw.storeAt(KIT, 'alice')
  await assert.rejects(
    gw.accessToken(store, 'svc', store.connectors().svc, { force: true, f }),
    /the login could not be renewed \(token endpoint 401 invalid_client\)/,
  )
  const dropped = JSON.parse(fs.readFileSync(loginsFile(), 'utf8')).svc
  assert.equal(dropped.clientId, undefined, 'the dead registered client id is gone')
  assert.equal(dropped.clientSecret, undefined, 'its secret is gone')
  assert.match(dropped.error, /invalid_client/)

  const next = await signIn()
  assert.equal(new URL(next.url).searchParams.get('client_id'), 'client-2', 'a new client was registered')
  assert.equal(registrations, 2)
  assert.equal(savedLogin().clientId, 'client-2')
})

test('a client refused at the token exchange is dropped, so the next sign-in registers instead of reusing it', async () => {
  active = undefined
  registrations = 0
  await signIn()
  assert.equal(registrations, 1)

  // The service dropped the registration: sign-in reuses client-1 and the token exchange gets invalid_client.
  active = undefined
  const second = await gw.startLogin('svc', { redirect: REDIRECT, f })
  assert.equal(new URL(second.url).searchParams.get('client_id'), 'client-1', 'reuses the saved client first')
  await assert.rejects(
    gw.finishLogin(`${second.redirectUri}?code=code-2&state=${second.state}`, { f }),
    /token endpoint 401 invalid_client/,
  )
  const dropped = JSON.parse(fs.readFileSync(loginsFile(), 'utf8')).svc
  assert.equal(dropped.clientId, undefined)
  assert.equal(dropped.clientSecret, undefined)

  const third = await gw.startLogin('svc', { redirect: REDIRECT, f })
  assert.equal(new URL(third.url).searchParams.get('client_id'), 'client-2', 'the next sign-in registers again')
  await gw.finishLogin(`${third.redirectUri}?code=code-3&state=${third.state}`, { f })
  assert.equal(savedLogin().clientId, 'client-2')
})

test('an OAuth app of the person\'s own is not dropped when the service refuses it', async () => {
  fs.writeFileSync(
    path.join(KIT, 'connectors.json'),
    JSON.stringify({
      connectors: {
        own: {
          type: 'http',
          url: 'https://mcp.svc.example.com/mcp',
          oauthClient: { id: 'own-client', secret: '${OWN_CLIENT_SECRET}' },
        },
      },
    }),
  )
  fs.writeFileSync(path.join(KIT, 'secrets.json'), JSON.stringify({ taskdesk: { OWN_CLIENT_SECRET: 'own-secret' } }), {
    mode: 0o600,
  })
  const store = gw.storeAt(KIT, 'alice')
  store.saveLogin('own', {
    serverUrl: 'https://mcp.svc.example.com/mcp',
    clientId: 'own-client',
    accessToken: 'at',
    refreshToken: 'rt',
    expiresAt: Date.now() - 1000,
    tokenEndpoint: 'https://auth.svc.example.com/token',
  })
  active = undefined
  await assert.rejects(gw.accessToken(store, 'own', store.connectors().own, { force: true, f }), /invalid_client/)
  assert.equal(store.logins().own.clientId, 'own-client', 'the own app id stays in the connector settings')
})
