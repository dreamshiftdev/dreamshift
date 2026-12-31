// `taskdesk sync` (lib/sync.mjs): a temp HOME stands for the Mac with two Claude accounts.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksync-')))
const { sync } = await import('../lib/sync.mjs')
const S = path.join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions')

test('an edited scheduled task reaches the account that still has the old copy (#7042)', () => {
  const put = (acct, scheduledTasks, ageMs) => {
    const f = path.join(S, acct, 'org1', 'scheduled-tasks.json')
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, JSON.stringify({ scheduledTasks }))
    const at = new Date(Date.now() - ageMs)
    fs.utimesSync(f, at, at)
  }
  const tasks = acct => JSON.parse(fs.readFileSync(path.join(S, acct, 'org1', 'scheduled-tasks.json'), 'utf8')).scheduledTasks
  put('acctA', [{ id: 't1', cron: '0 9 * * *', enabled: true }, { id: 't3' }], 2 * 86400000)
  put('acctB', [{ id: 't1', cron: '30 8 * * 1-5', enabled: false }, { id: 't2' }], 3600000)
  sync({ apply: true, quiet: true })
  assert.deepEqual(tasks('acctA'), [{ id: 't1', cron: '30 8 * * 1-5', enabled: false }, { id: 't3' }, { id: 't2' }])
  assert.deepEqual(tasks('acctB'), [{ id: 't1', cron: '30 8 * * 1-5', enabled: false }, { id: 't2' }, { id: 't3' }])
  assert.deepEqual(sync({ apply: true, quiet: true }), [])
})

test('a desktop config kept as a link (dotfiles) stays a link: the new value goes to the file it points at', () => {
  const app = path.dirname(S)
  for (const acct of ['acctA', 'acctB']) fs.mkdirSync(path.join(S, acct, 'org1'), { recursive: true })
  const real = path.join(process.env.HOME, 'dotfiles', 'claude_desktop_config.json')
  fs.mkdirSync(path.dirname(real), { recursive: true })
  fs.writeFileSync(real, JSON.stringify({ preferences: { bypassPermissionsByAccount: { acctA: true } } }))
  fs.symlinkSync(real, path.join(app, 'claude_desktop_config.json'))
  sync({ apply: true, quiet: true })
  assert.ok(fs.lstatSync(path.join(app, 'claude_desktop_config.json')).isSymbolicLink())
  assert.equal(JSON.parse(fs.readFileSync(real, 'utf8')).preferences.bypassPermissionsByAccount.acctB, true)
})

test('sync skips a dangling session symlink instead of crashing with ENOENT', () => {
  const dir = path.join(S, 'acctA', 'org1')
  fs.mkdirSync(dir, { recursive: true })
  const link = path.join(dir, 'local_dangling.json')
  fs.symlinkSync(path.join(dir, 'does-not-exist.json'), link)
  try {
    assert.doesNotThrow(() => sync({ apply: true, quiet: true }))
  } finally {
    fs.rmSync(link, { force: true })
  }
})

const session = (acct, name, text, ageMs) => {
  const f = path.join(S, acct, 'org1', name)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
  const at = new Date(Date.now() - ageMs)
  fs.utimesSync(f, at, at)
  return f
}
const readSession = (acct, name) => fs.readFileSync(path.join(S, acct, 'org1', name), 'utf8')

test('a session copy that fails halfway (a full disk) leaves no part of it to spread on the next run', () => {
  const good = JSON.stringify({ sessionId: 'half', title: 'Important session', messages: Array(50).fill('hello') })
  session('cutA', 'local_half.json', good, 60_000)
  fs.mkdirSync(path.join(S, 'cutB', 'org1'), { recursive: true })
  const write = fs.writeFileSync
  fs.writeFileSync = (file, data, o) => {
    if (!String(file).includes(path.join('cutB', 'org1', 'local_half.json'))) return write(file, data, o)
    fs.writeFileSync = write
    write(file, String(data).slice(0, 40), o)
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
  }
  try {
    assert.throws(() => sync({ apply: true, quiet: true }), /ENOSPC/)
  } finally {
    fs.writeFileSync = write
  }
  // The disk has room again: the next run copies the whole session, and the original stays as it was.
  sync({ apply: true, quiet: true })
  assert.equal(readSession('cutA', 'local_half.json'), good)
  assert.equal(readSession('cutB', 'local_half.json'), good)
  assert.deepEqual(fs.readdirSync(path.join(S, 'cutB', 'org1')).filter(n => n.endsWith('.tmp')), [])
})

test('a newest session copy that is not whole JSON does not replace the good copies', () => {
  const good = JSON.stringify({ sessionId: 'torn', title: 'Kept' })
  session('tornA', 'local_torn.json', good, 3_600_000)
  session('tornB', 'local_torn.json', good.slice(0, 20), 1000)
  sync({ apply: true, quiet: true })
  assert.equal(readSession('tornA', 'local_torn.json'), good)
})
