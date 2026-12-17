// Saving one connector sign-in rewrites gateway-logins.json. A file that is not valid JSON must be
// left alone, or every other sign-in is replaced by the one just saved.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cklogins-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')

const gw = await import('../lib/gateway.mjs')

test('a login file that is not valid JSON is left alone', () => {
  gw.saveLogin('one', { accessToken: 'keep' })
  const broken = fs.readFileSync(gw.LOGINS, 'utf8').replace(/}\s*$/, '},}')
  fs.writeFileSync(gw.LOGINS, broken)
  assert.throws(() => gw.saveLogin('two', { accessToken: 'new' }), /not valid JSON/)
  assert.equal(fs.readFileSync(gw.LOGINS, 'utf8'), broken)
})
