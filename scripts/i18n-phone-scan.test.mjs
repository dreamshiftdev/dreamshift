import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { keysUsed, scanApp } from './i18n-phone-scan.mjs'

test('keysUsed: an escaped backslash before n stays a backslash and an n', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-scan-')), 'a.swift')
  fs.writeFileSync(file, 'tr("a\\\\nb") + tr("c\\nd \\"e\\"")')
  assert.deepEqual(keysUsed('ios', [path.relative('.', file)]).map((k) => k.key), ['a\\nb', 'c\nd "e"'])
})

test('keysUsed: plural() hands both of its keys to tr()', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-scan-')), 'a.kt')
  fs.writeFileSync(file, 'Text(plural("1 login", "{n} logins", count("login"), "vault" to v))')
  assert.deepEqual(keysUsed('android', [path.relative('.', file)]).map((k) => k.key), ['1 login', '{n} logins'])
})

test('an absolute path reads the same as the repo-relative one', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-phone-')), 'Sample.swift')
  fs.writeFileSync(file, 'let a = tr("Synthetic phone key 47092")\nlet b = Text("Untranslated label")\n')
  assert.deepEqual(keysUsed('ios', [file]).map((k) => k.key), keysUsed('ios', [path.relative('.', file)]).map((k) => k.key))
  assert.deepEqual(scanApp('ios', [file]).map((h) => h.text), scanApp('ios', [path.relative('.', file)]).map((h) => h.text))
  assert.deepEqual(scanApp('ios', [file]).map((h) => h.text), ['Untranslated label'])
})

test('an unreadable input says which file it was', () => {
  const missing = 'no/such/phone-file.swift'
  assert.throws(() => keysUsed('ios', [missing]), new RegExp(`cannot read ${missing}`))
  assert.throws(() => scanApp('ios', [missing]), new RegExp(`cannot read ${missing}`))
})
