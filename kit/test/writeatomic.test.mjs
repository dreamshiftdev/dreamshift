// The one whole-file write (lib/writeatomic.cjs): a link is followed, the file's mode stays, a failure leaves the old
// content and no temp file, and the desktop app carries the same file.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { writeFileAtomic, writeFileAtomicAsync } from '../lib/writeatomic.cjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const tmpDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-writeatomic-')))
const posix = { skip: process.platform === 'win32' && 'modes and links are POSIX' }

test('a link stays a link, its target (also one not there yet) gets the content; the mode stays, a given one wins', posix, () => {
  const dir = tmpDir()
  const real = path.join(dir, 'dotfiles', 'MEMORY.md')
  const link = path.join(dir, 'MEMORY.md')
  fs.mkdirSync(path.dirname(real))
  fs.symlinkSync(real, link) // dangling: the target comes with the first write
  writeFileAtomic(link, 'one\n', { mtimeMs: 1e12 })
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.equal(fs.readFileSync(real, 'utf8'), 'one\n')
  assert.equal(fs.statSync(real).mtimeMs, 1e12)
  fs.chmodSync(real, 0o640)
  writeFileAtomic(link, Buffer.from('two\n'))
  assert.equal(fs.readFileSync(real, 'utf8'), 'two\n')
  assert.equal(fs.statSync(real).mode & 0o777, 0o640, 'a rewrite keeps the mode')
  writeFileAtomic(real, 'key', { mode: 0o600, dirMode: 0o700 })
  assert.equal(fs.statSync(real).mode & 0o777, 0o600)
  const fresh = path.join(dir, 'new', 'deep', 'token')
  writeFileAtomic(fresh, 'x', { mode: 0o600, dirMode: 0o700 })
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.dirname(fresh)).mode & 0o777, 0o700)
  assert.deepEqual(fs.readdirSync(path.dirname(real)), ['MEMORY.md'], 'no temp file beside it')
})

test('a write that fails leaves the old content and no temp file', () => {
  const dir = tmpDir()
  const file = path.join(dir, 'state.json')
  writeFileAtomic(file, '{"ok":true}')
  assert.throws(() => writeFileAtomic(file, { not: 'data' }), TypeError) // fails mid-write
  assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}')
  const taken = path.join(dir, 'taken')
  fs.mkdirSync(path.join(taken, 'inside'), { recursive: true }) // a folder that is not empty: the rename fails
  assert.throws(() => writeFileAtomic(taken, 'x'))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['state.json', 'taken'])
})

test('async: parallel writes never share a temp file, the last one wins, a failure leaves nothing', async () => {
  const dir = tmpDir()
  const file = path.join(dir, 'b.txt')
  await Promise.all(['1', '2', '3'].map(t => writeFileAtomicAsync(file, t)))
  assert.match(fs.readFileSync(file, 'utf8'), /^[123]$/)
  await writeFileAtomicAsync(file, 'last')
  assert.equal(fs.readFileSync(file, 'utf8'), 'last')
  fs.mkdirSync(path.join(dir, 'taken', 'inside'), { recursive: true })
  await assert.rejects(writeFileAtomicAsync(path.join(dir, 'taken'), 'x'))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.txt', 'taken'])
})

test('the desktop app carries the same file, byte for byte', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'writeatomic.cjs'), 'utf8'), fs.readFileSync(path.join(ROOT, 'kit', 'lib', 'writeatomic.cjs'), 'utf8'))
})
