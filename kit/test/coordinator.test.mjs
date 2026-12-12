import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { emptyStatus, pageUrl, tilde } from '../lib/coordinator.mjs'

test('pageUrl: the status page on status.localhost, port from the config', () => {
  assert.equal(pageUrl({}), 'http://status.localhost:5250')
  assert.equal(pageUrl({ coordinatorPort: 5399 }), 'http://status.localhost:5399')
  assert.equal(pageUrl({ coordinatorPort: 0 }), 'http://status.localhost:0')
  assert.equal(pageUrl({ coordinatorPort: null }), 'http://status.localhost:5250')
})

test('tilde: a home path shortens, anything else stays', () => {
  assert.equal(tilde(path.join(os.homedir(), 'projects', 'app')), '~' + path.sep + path.join('projects', 'app'))
  assert.equal(tilde('/etc/passwd'), '/etc/passwd')
  assert.equal(tilde('relative/path.js'), 'relative/path.js')
  assert.equal(tilde(''), '')
})

test('emptyStatus: the five sections start empty, fresh every call', () => {
  const a = emptyStatus()
  assert.equal(a.updatedBy, 'taskdesk setup')
  assert.deepEqual([a.waitingForYou, a.checkNow, a.inProgress, a.nextUp, a.notes], [[], [], [], [], []])
  assert.ok(Math.abs(Date.parse(a.updatedAt) - Date.now()) < 5000)
  a.notes.push('x')
  assert.deepEqual(emptyStatus().notes, [], 'a later call is not shared with the first')
})
