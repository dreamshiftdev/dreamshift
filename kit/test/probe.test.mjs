// How a remote server wants you to log in (lib/probe.mjs loginMethod), read from its public OAuth metadata.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { LOGIN_TEXT, loginMethod } from '../lib/probe.mjs'

/** Answers the authorization-server metadata the probe asks for; everything else 404s (not an open server). */
function stub(meta) {
  const real = globalThis.fetch
  globalThis.fetch = async (u) => {
    const p = new URL(u).pathname
    if (p.startsWith('/.well-known/oauth-authorization-server') || p.startsWith('/.well-known/openid-configuration')) return Response.json(meta)
    return new Response('', { status: 404 })
  }
  return () => {
    globalThis.fetch = real
  }
}

const server = (extra = {}) => ({
  issuer: 'https://mcp.example.com',
  authorization_endpoint: 'https://mcp.example.com/authorize',
  token_endpoint: 'https://mcp.example.com/token',
  ...extra,
})

test('probe: registration means a browser login', async (t) => {
  t.after(stub(server({ registration_endpoint: 'https://mcp.example.com/register' })))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'login')
})

test('probe: no registration and no client metadata document means an OAuth app of your own', async (t) => {
  t.after(stub(server()))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'own-app')
})

test('probe: a client metadata document (CIMD) is not an OAuth app of your own', async (t) => {
  t.after(stub(server({ client_id_metadata_document_supported: true })))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'cimd')
  assert.equal(LOGIN_TEXT.cimd, 'needs a client metadata document')
})

const listening = s => new Promise(r => (s.listening ? r() : s.once('listening', r)))

/** A stand-in server for `answers` ({ path: { status, type, body } }, JSON unless `type` says otherwise; read at each
 *  request, so a test fills in what needs the port). Every other path answers 404. It closes when the test ends. */
async function standIn(t, answers) {
  const s = { paths: [], origin: '', url: '' }
  const srv = http.createServer((req, res) => {
    s.paths.push(req.url)
    const a = answers[new URL(req.url, 'http://stand-in').pathname]
    res.writeHead(a ? a.status ?? 200 : 404, { 'content-type': a?.type ?? 'application/json' })
    res.end(typeof a?.body === 'string' ? a.body : JSON.stringify(a?.body ?? {}))
  })
  srv.listen(0, '127.0.0.1')
  await listening(srv)
  s.origin = `http://127.0.0.1:${srv.address().port}`
  s.url = `${s.origin}/mcp`
  t.after(() => new Promise(r => srv.close(r)))
  return s
}

const RESOURCE = '/.well-known/oauth-protected-resource/mcp'
const AUTH = '/.well-known/oauth-authorization-server'
const OIDC = '/.well-known/openid-configuration'
const signIn = { authorization_endpoint: '/authorize', token_endpoint: '/token' }
const register = { ...signIn, registration_endpoint: '/register' }
// The server asks for a sign-in, so the login comes from its metadata alone.
const asksSignIn = { '/mcp': { status: 401, type: 'text/plain', body: 'sign in' } }

test('a server that answers initialize without a sign-in is open, also when it offers one: nothing about the sign-in is read', async (t) => {
  const s = await standIn(t, { '/mcp': { body: { jsonrpc: '2.0', id: 1, result: {} } }, [RESOURCE]: { body: { authorization_servers: ['https://idp.example.com'] } } })
  assert.equal(await loginMethod(s.url), 'open')
  assert.equal(s.paths.some((p) => p.startsWith('/.well-known/')), false)
})

test('OAuth that lets a client register itself is a browser login', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: [s.origin] } }
  a[AUTH] = { body: register }
  assert.equal(await loginMethod(s.url), 'login')
})

test('OAuth without a registration is a login that needs an OAuth app of your own', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: [s.origin] } }
  a[AUTH] = { body: signIn }
  assert.equal(await loginMethod(s.url), 'own-app')
})

test('the sign-in server is asked at its own address, also one with a path of its own', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: [`${s.origin}/idp`] } }
  a[`${AUTH}/idp`] = { body: register }
  assert.equal(await loginMethod(s.url), 'login')
})

test('the resource is also looked up at the host root, and the sign-in server named there is used', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a['/.well-known/oauth-protected-resource'] = { body: { authorization_servers: [s.origin] } }
  a[AUTH] = { body: signIn }
  assert.equal(await loginMethod(s.url), 'own-app')
})

test('without resource metadata the server itself is the sign-in server, also read at its OIDC discovery address', async (t) => {
  const s = await standIn(t, { ...asksSignIn, [OIDC]: { body: register } })
  assert.equal(await loginMethod(s.url), 'login')
})

test('a redirect to a sign-in page is not an answer, and a server with nothing readable is unknown', async (t) => {
  const s = await standIn(t, { '/mcp': { status: 302, type: 'text/html', body: '' } })
  assert.equal(await loginMethod(s.url), 'unknown')
})

test('metadata that is not JSON is unknown', async (t) => {
  const page = { type: 'text/html', body: '<html>Sign in</html>' }
  const s = await standIn(t, { ...asksSignIn, [RESOURCE]: page, [AUTH]: page })
  assert.equal(await loginMethod(s.url), 'unknown')
})

test('a sign-in server address that is not an address is skipped: the login is unknown, never an error', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: ['not an address'] } }
  assert.equal(await loginMethod(s.url), 'unknown')
})

test('a sign-in server list that is not a list names none: the server itself is asked', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: s.origin } }
  a[AUTH] = { body: register }
  assert.equal(await loginMethod(s.url), 'login')
})

test('one address that is not an address among good ones does not hide the good one', async (t) => {
  const a = { ...asksSignIn }
  const s = await standIn(t, a)
  a[RESOURCE] = { body: { authorization_servers: [42, 'not an address', s.origin] } }
  a[AUTH] = { body: register }
  assert.equal(await loginMethod(s.url), 'login')
})

test('an address that is not a url is unknown, without a request', async (t) => {
  const s = await standIn(t, {})
  assert.equal(await loginMethod('not a url'), 'unknown')
  assert.equal(s.paths.length, 0)
})
