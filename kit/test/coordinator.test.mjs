// Coordinator helpers (lib/coordinator.mjs): tilde shortening.
// Run: node --test test/coordinator.test.mjs
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { tilde } from '../lib/coordinator.mjs'

test('tilde: only the home folder itself shortens, not a sibling folder with the same prefix', () => {
  const home = os.homedir()
  assert.equal(tilde(home), '~')
  assert.equal(tilde(path.join(home, 'projects', 'app')), `~${path.sep}projects${path.sep}app`)
  assert.equal(tilde(home + '2' + path.sep + 'projects' + path.sep + 'app'), home + '2' + path.sep + 'projects' + path.sep + 'app')
  assert.equal(tilde(path.join('/work', home, 'x')), path.join('/work', home, 'x'))
  assert.equal(tilde('/w/app'), '/w/app')
  assert.equal(tilde(''), '')
})
