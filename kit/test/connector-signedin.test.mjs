// signedInHere (lib/connectors.mjs): whether a connector that signs in on this machine has its sign-in (#6853), one row
// per kind. HOME / TASKDESK_KIT_HOME are temp folders.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksignedin-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const dir = process.env.TASKDESK_KIT_HOME
fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
const { setServerMode, signedInHere } = await import('../lib/connectors.mjs')

const remote = (extra = {}) => ({ type: 'http', url: 'https://mcp.example.com/mcp', login: 'login', ...extra })
const google = { recipe: 'google', type: 'stdio', command: 'uvx', email: 'a@example.com', env: { USER_GOOGLE_EMAIL: 'a@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } }
const ms365 = { recipe: 'ms365', type: 'stdio', command: 'npx', email: 'a@example.com', env: { MS365_MCP_TOKEN_CACHE_PATH: '${TASKDESK_KIT_HOME}/ms365.json' } }
// Claude Code's logins are read only for a connector that needs them.
const unread = () => assert.fail('Claude Code logins read for a connector without a sign-in there')

test('a remote OAuth connector counts as signed in only with its Claude Code login', () => {
  assert.equal(signedInHere('crm', remote(), () => ({})), false)
  assert.equal(signedInHere('crm', remote(), () => ({ 'crm|a1b2': { accessToken: 't' } })), true)
  assert.equal(signedInHere('crm', remote(), () => ({ 'crm-2|a1b2': { accessToken: 't' } })), false)
})

test('keys, local programs, open servers and connectors kept out of Claude Code have no sign-in to miss', () => {
  for (const c of [
    remote({ headers: { Authorization: 'Bearer ${CRM_KEY}' } }),
    { type: 'stdio', command: 'npx', args: ['some-server'] },
    remote({ login: 'open' }),
    remote({ level: 'never' }),
    remote({ level: 'approval' }),
    remote({ protected: { provider: 'example' } }),
  ])
    assert.equal(signedInHere('crm', c, unread), undefined, JSON.stringify(c))
})

test('a Google or Microsoft account by its token file', () => {
  assert.equal(signedInHere('google', google, unread), false)
  fs.writeFileSync(path.join(dir, 'google', 'a@example.com.json'), '{}')
  assert.equal(signedInHere('google', google, unread), true)
  assert.equal(signedInHere('ms365', ms365, unread), false)
  fs.writeFileSync(path.join(dir, 'ms365.json'), JSON.stringify({ Account: { a: { username: 'a@example.com' } }, RefreshToken: { r: { secret: 's', client_id: 'c' } } }))
  assert.equal(signedInHere('ms365', ms365, unread), true)
})

test('on a server the gateway holds the sign-ins: none here', () => {
  setServerMode('https://server.example.com')
  try {
    assert.equal(signedInHere('crm', remote(), unread), undefined)
  } finally {
    setServerMode(null)
  }
})
