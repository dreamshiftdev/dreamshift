import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { recentTranscripts } from '../lib/budget.mjs'

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-budget-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, '.claude', 'projects', 'demo')
  fs.mkdirSync(dir, { recursive: true })
  const valid = path.join(dir, 'valid.jsonl')
  fs.writeFileSync(valid, '{}\n')
  return { home, dir, valid }
}

test('recentTranscripts skips a dangling transcript symlink', t => {
  const { home, dir, valid } = fixture(t)
  fs.symlinkSync(path.join(dir, 'missing'), path.join(dir, 'stale.jsonl'))
  assert.deepEqual(recentTranscripts(home), [valid])
})

test('recentTranscripts excludes directories with a .jsonl suffix', t => {
  const { home, dir, valid } = fixture(t)
  fs.mkdirSync(path.join(dir, 'directory.jsonl'))
  assert.deepEqual(recentTranscripts(home), [valid])
})

test('recentTranscripts preserves age, order and limit', t => {
  const { home, dir, valid } = fixture(t)
  const now = Date.now()
  const newer = path.join(dir, 'newer.jsonl')
  const older = path.join(dir, 'older.jsonl')
  fs.writeFileSync(newer, '{}\n')
  fs.writeFileSync(older, '{}\n')
  fs.utimesSync(valid, new Date(now - 1000), new Date(now - 1000))
  fs.utimesSync(newer, new Date(now), new Date(now))
  fs.utimesSync(older, new Date(now - 4 * 86400000), new Date(now - 4 * 86400000))
  assert.deepEqual(recentTranscripts(home, { now }), [newer, valid])
  assert.deepEqual(recentTranscripts(home, { now, max: 1 }), [newer])
})
