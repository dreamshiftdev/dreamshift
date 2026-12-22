// Scheduled tasks in `taskdesk sync` (lib/sync.mjs, #7042): the newest copy of each task wins, like sessions, and
// nothing is deleted. Before, only tasks missing in an account were copied, so an edit made in one account never
// reached the others.
// Run: node --test test/sync-scheduled.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksync-')))
process.env.HOME = root
const { sync } = await import('../lib/sync.mjs')

const SESSIONS = path.join(root, 'Library', 'Application Support', 'Claude', 'claude-code-sessions')
const A = path.join(SESSIONS, 'acctA', 'org1')
const B = path.join(SESSIONS, 'acctB', 'org1')
const file = d => path.join(d, 'scheduled-tasks.json')
const read = d => JSON.parse(fs.readFileSync(file(d), 'utf8')).scheduledTasks
function put(d, tasks, ageMs) {
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(file(d), JSON.stringify({ scheduledTasks: tasks }))
  const at = new Date(Date.now() - ageMs)
  fs.utimesSync(file(d), at, at)
}

test('an edited scheduled task reaches every account; tasks only one account has are kept', () => {
  const day = 86_400_000
  put(A, [{ id: 't1', name: 'Daily report', cron: '0 9 * * *', enabled: true }, { id: 't3', name: 'Only in A' }], 2 * day)
  put(B, [{ id: 't1', name: 'Daily report v2', cron: '30 8 * * 1-5', enabled: false }, { id: 't2', name: 'Weekly backup' }], day / 24)

  sync({ apply: true, quiet: true })
  const edited = { id: 't1', name: 'Daily report v2', cron: '30 8 * * 1-5', enabled: false }
  assert.deepEqual(read(A).find(t => t.id === 't1'), edited, 'the newer edit replaces the old copy')
  assert.deepEqual(read(B).find(t => t.id === 't1'), edited, 'the newer edit stays')
  assert.deepEqual(read(A).map(t => t.id).sort(), ['t1', 't2', 't3'])
  assert.deepEqual(read(B).map(t => t.id).sort(), ['t1', 't2', 't3'], 'nothing is deleted, the older file’s own task is copied too')

  assert.deepEqual(sync({ apply: true, quiet: true }), [], 'a second run has nothing left to do')
})
