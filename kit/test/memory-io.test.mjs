// The file side of `taskdesk memory sync` and of the memory export/restore (lib/memory-io.mjs): what it writes, and
// that a note stays as private as the store keeps it (lib/memstore.mjs: the folder 0o700, every note 0o600, since only
// the person may read their memory - also on a server where other people have an account of their own).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const { writeMemory, removeMemory } = await import('../lib/memory-io.mjs')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckmemio-')))
const dirOf = (name) => {
  const d = path.join(root, name)
  fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex')
const put = (dir, name, text, mode = 0o600) => {
  const p = path.join(dir, name)
  fs.writeFileSync(p, text, { mode })
  fs.chmodSync(p, mode)
  return { name, content: Buffer.from(text).toString('base64'), mtimeMs: Date.now(), expect: sha1(fs.readFileSync(p)) }
}
const modeOf = (p) => fs.statSync(p).mode & 0o777

test('a note a sync replaces stays private (0o600), as the store keeps it', () => {
  const dir = dirOf('replace')
  const plan = put(dir, 'personal-facts.md', '# old\n')
  const r = writeMemory(dir, { files: [{ ...plan, content: Buffer.from('# new\n').toString('base64') }], backup: path.join(dir, 'backups', 'run1') })
  assert.deepEqual(r, { 'personal-facts.md': 'ok' })
  assert.equal(fs.readFileSync(path.join(dir, 'personal-facts.md'), 'utf8'), '# new\n')
  assert.equal(modeOf(path.join(dir, 'personal-facts.md')), 0o600, 'not readable by another user of the same server')
})

test('a note this side brings for the first time is private too', () => {
  const dir = dirOf('new')
  const r = writeMemory(dir, { files: [{ name: 'merge-without-asking.md', content: Buffer.from('# body\n').toString('base64'), mtimeMs: Date.now(), expect: null }], backup: path.join(dir, 'backups', 'run1') })
  assert.deepEqual(r, { 'merge-without-asking.md': 'ok' })
  assert.equal(modeOf(path.join(dir, 'merge-without-asking.md')), 0o600)
})

test('a memory folder the sync has to make is private (0o700)', () => {
  const dir = path.join(root, 'made-by-sync', 'memory')
  writeMemory(dir, { files: [{ name: 'MEMORY.md', content: Buffer.from('# Memory\n').toString('base64'), mtimeMs: Date.now(), expect: null }], backup: path.join(root, 'made-by-sync', 'backups', 'run1') })
  assert.equal(modeOf(dir), 0o700)
})

test('the note it replaces is kept whole in the backup folder', () => {
  const dir = dirOf('backup')
  const plan = put(dir, 'decisions.md', '# what we decided\n')
  const backup = path.join(dir, 'backups', 'run1')
  writeMemory(dir, { files: [{ ...plan, content: Buffer.from('# what we decided, again\n').toString('base64') }], backup })
  assert.equal(fs.readFileSync(path.join(backup, 'decisions.md'), 'utf8'), '# what we decided\n')
})

test('a note the other side changed meanwhile is not written', () => {
  const dir = dirOf('changed')
  put(dir, 'notes.md', '# mine\n')
  const r = writeMemory(dir, { files: [{ name: 'notes.md', content: Buffer.from('# theirs\n').toString('base64'), mtimeMs: Date.now(), expect: sha1('# another copy\n') }], backup: path.join(dir, 'backups', 'run1') })
  assert.deepEqual(r, { 'notes.md': 'changed' })
  assert.equal(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), '# mine\n')
})

test('a forgotten note goes to .trash with a tombstone, and the folder stays private', () => {
  const dir = dirOf('forget')
  const plan = put(dir, 'old-fact.md', '# old\n')
  assert.deepEqual(removeMemory(dir, { names: [{ name: plan.name, expect: plan.expect }], at: 1_700_000_000_000 }), { 'old-fact.md': 'ok' })
  assert.equal(fs.existsSync(path.join(dir, 'old-fact.md')), false)
  assert.equal(fs.existsSync(path.join(dir, '.trash', '1700000000000-old-fact.md')), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.tombstones.json'), 'utf8')), { 'old-fact.md': 1_700_000_000_000 })
})
