// A Google account connector signed in for at most N days (lib/signin.mjs): the state `gateway status` reports, the
// token file deleted past the maximum age (never a revoke), the clock for a token without a recorded sign-in, and
// `taskdesk max-age`. HOME / TASKDESK_KIT_HOME are temp folders.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksignin-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const dir = process.env.TASKDESK_KIT_HOME
fs.mkdirSync(path.join(dir, 'google'), { recursive: true })
const { emailOf, googleAccount, loadSignins, recordSignin, setMaxAge, signinState, tokenFile } = await import('../lib/signin.mjs')

const google = (email, extra = {}) => ({ recipe: 'google', type: 'stdio', command: 'uvx', email, env: { USER_GOOGLE_EMAIL: email, WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' }, ...extra })
const DAY = 24 * 3600e3

test('only Google accounts with a token file here count, never a protected one', () => {
  assert.equal(googleAccount(google('a@example.com')), true)
  assert.equal(googleAccount(google('a@example.com', { protected: { provider: 'google' } })), false)
  assert.equal(googleAccount({ recipe: 'google', type: 'stdio', email: 'a@example.com', env: {} }), false)
  assert.equal(googleAccount({ type: 'http', url: 'https://x' }), false)
  assert.equal(tokenFile(google('a@example.com')), path.join(dir, 'google', 'a@example.com.json'))
  assert.equal(tokenFile(google('../evil')), null)
})

test('signed in while the token file is there; no maximum age: no end', () => {
  const c = google('free@example.com')
  assert.deepEqual(signinState('free', c), { signedIn: false })
  fs.writeFileSync(tokenFile(c), '{}')
  assert.deepEqual(signinState('free', c), { signedIn: true })
})

test('past its maximum age the token file goes and it reports signed out', () => {
  const c = google('week@example.com')
  const file = tokenFile(c)
  fs.writeFileSync(file, '{}')
  const at = Date.parse('2026-12-02T00:56:00Z')
  setMaxAge('week', 7)
  recordSignin('week', at)
  const s = signinState('week', c, { now: at + 6 * DAY })
  assert.deepEqual(s, { signedIn: true, signedInAt: '2026-12-02T00:56:00.000Z', maxAgeDays: 7, expiresAt: '2026-12-09T00:56:00.000Z' })
  assert.ok(fs.existsSync(file))
  const late = signinState('week', c, { now: at + 7 * DAY + 1 })
  assert.equal(late.signedIn, false)
  assert.equal(late.expired, true)
  assert.equal(late.expiresAt, '2026-12-09T00:56:00.000Z')
  assert.equal(fs.existsSync(file), false)
  // Told once: the next read is plain signed out.
  assert.equal(signinState('week', c, { now: at + 8 * DAY }).expired, undefined)
})

test('a token without a recorded sign-in starts its clock now', () => {
  const c = google('copied@example.com')
  fs.writeFileSync(tokenFile(c), '{}')
  setMaxAge('copied', 3)
  const now = Date.parse('2026-12-05T10:00:00Z')
  const s = signinState('copied', c, { now })
  assert.equal(s.signedInAt, '2026-12-05T10:00:00.000Z')
  assert.equal(s.expiresAt, '2026-12-08T10:00:00.000Z')
  assert.equal(loadSignins().copied.signedInAt, '2026-12-05T10:00:00.000Z')
  setMaxAge('copied', null)
  assert.equal(loadSignins().copied.maxAgeDays, undefined)
})

test('taskdesk max-age sets it and reports the end; gateway status shows it', () => {
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'taskdesk')
  const c = google('cli@example.com')
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { 'google-cli': c } }))
  fs.writeFileSync(tokenFile(c), '{}')
  const env = { ...process.env, HOME: root, TASKDESK_KIT_HOME: dir }
  const out = execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '7', '--signed-in-at', '2099-01-01T00:00:00Z'], { env, encoding: 'utf8' })
  assert.match(out, /at most 7 day\(s\), signed in 2099-01-01T00:00:00.000Z, ends 2099-01-08T00:00:00.000Z/)
  const status = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env, encoding: 'utf8' }))
  const row = status.connectors.find((r) => r.name === 'google-cli')
  assert.equal(row.loginable, true)
  assert.equal(row.signedIn, true)
  assert.equal(row.expiresAt, '2099-01-08T00:00:00.000Z')
  // Long past: the status read itself forgets the sign-in.
  execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '7', '--signed-in-at', '2020-01-01T00:00:00Z'], { env, encoding: 'utf8' })
  const after = JSON.parse(execFileSync(process.execPath, [bin, 'gateway', 'status', '--json'], { env, encoding: 'utf8' })).connectors.find((r) => r.name === 'google-cli')
  assert.equal(after.signedIn, false)
  assert.equal(fs.existsSync(tokenFile(c)), false)
  assert.throws(() => execFileSync(process.execPath, [bin, 'max-age', 'google-cli', '0'], { env, stdio: 'pipe' }))
})

// `emailOf`: the connector's own `email` field wins, then its USER_GOOGLE_EMAIL env, else nothing (taskdeskdev#1935).
test('emailOf picks the Google address: email field, then env var, else nothing', () => {
  // The email field wins over the env var, even when they disagree.
  assert.equal(emailOf({ email: 'a@example.com', env: { USER_GOOGLE_EMAIL: 'b@example.com' } }), 'a@example.com')
  // The env var is used when `email` is missing or null.
  assert.equal(emailOf({ env: { USER_GOOGLE_EMAIL: 'c@example.com' } }), 'c@example.com')
  assert.equal(emailOf({ email: null, env: { USER_GOOGLE_EMAIL: 'd@example.com' } }), 'd@example.com')
  // An empty `email` stays empty — it does not fall through to the env var.
  assert.equal(emailOf({ email: '', env: { USER_GOOGLE_EMAIL: 'e@example.com' } }), '')
  // No email anywhere, a connector without env, and a missing connector all give undefined.
  assert.equal(emailOf({}), undefined)
  assert.equal(emailOf({ email: 'f@example.com' }), 'f@example.com')
  assert.equal(emailOf(undefined), undefined)
  assert.equal(emailOf(null), undefined)
})
