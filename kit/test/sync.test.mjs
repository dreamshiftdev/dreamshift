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

// The limit of the rule above: the winner is picked per file, not per task (scheduled-tasks.json
// keeps no change time per task). When two accounts edit different tasks between two syncs, the
// file changed last wins for every task in it, so the earlier edit in the other account is lost.
// This pins that behaviour; keeping both edits needs a change time per task.
test('scheduled tasks: the file changed last wins for every task in it, also one edited elsewhere', () => {
  const put = (acct, scheduledTasks, ageMs) => {
    const f = path.join(S, acct, 'org2', 'scheduled-tasks.json')
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, JSON.stringify({ scheduledTasks }))
    const at = new Date(Date.now() - ageMs)
    fs.utimesSync(f, at, at)
  }
  const tasks = acct => JSON.parse(fs.readFileSync(path.join(S, acct, 'org2', 'scheduled-tasks.json'), 'utf8')).scheduledTasks.filter(t => t.id.startsWith('s')) // the first test's tasks reach every account too
  // acctC turned s1 off two hours ago; acctD renamed s2 an hour ago and still has the old s1.
  put('acctC', [{ id: 's1', enabled: false }, { id: 's2', name: 'old' }], 2 * 3600000)
  put('acctD', [{ id: 's1', enabled: true }, { id: 's2', name: 'new' }], 3600000)
  sync({ apply: true, quiet: true })
  const newest = [{ id: 's1', enabled: true }, { id: 's2', name: 'new' }]
  assert.deepEqual(tasks('acctC'), newest)
  assert.deepEqual(tasks('acctD'), newest)
  assert.deepEqual(sync({ apply: true, quiet: true }), [])
})
