import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { seedAuditTask, STATES, waitForAuditElement } from './design-audit.mjs'

test('the two task audit views use the seeded question and conversation', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-audit-fixture-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  seedAuditTask(data, 3000)
  const [task] = JSON.parse(fs.readFileSync(path.join(data, 'tasks.json'), 'utf8'))
  const events = fs.readFileSync(path.join(data, 'events', `${task.id}.jsonl`), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(task.pending, 'ask')
  assert.equal(task.busy, false)
  assert.equal(task.sessionId, null)
  assert.deepEqual(events.map(e => e.kind), ['user', 'assistant', 'ask'])
  assert.deepEqual(events[2].links, [])
  assert.deepEqual(events[2].commands, [])
  assert.equal(events[2].options.length, 2)
  const question = STATES.find(([id]) => id === 'task-fixture')
  const reply = STATES.find(([id]) => id === 'task-reply')
  assert.equal(question[3], task.id)
  assert.equal(reply[3], task.id)
  assert.ok(question[2].some(s => s.text === events[2].question))
  assert.ok(reply[2].some(s => s.text === events[1].text))
  assert.throws(() => seedAuditTask(data, 4000), { code: 'EEXIST' })
})

test('a task that did not mount cannot silently pass the audit', async () => {
  let checks = 0
  const missing = { eval: async (_fn, selector, message) => {
    assert.equal(selector, '.dock-card.ask')
    assert.equal(message, 'Demo question')
    checks++
    return false
  } }
  await assert.rejects(waitForAuditElement(missing, '.dock-card.ask', 'Demo question', 0), /Expected visible.*Demo question/)
  assert.equal(checks, 1)
  await waitForAuditElement({ eval: async () => true }, '.dock-card.ask', 'Demo question', 0)
})
