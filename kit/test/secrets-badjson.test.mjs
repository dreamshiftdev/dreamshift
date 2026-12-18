// A key store that is not valid JSON must be left alone. Treating it as empty and writing it back
// deletes every other key (the Linux file store, and the file store on a Mac).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckbadjson-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'

const secrets = await import('../lib/secrets.mjs')

test('a key store that is not valid JSON is left alone', () => {
  secrets.setSecret('OTHER_KEY', 'keep-me')
  const file = secrets.STORE
  const broken = fs.readFileSync(file, 'utf8').replace(/}\s*$/, '},}')
  fs.writeFileSync(file, broken)
  assert.throws(() => secrets.setSecret('NEW_KEY', 'nope'), /not valid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), broken)
  assert.throws(() => secrets.setSecrets({ NEW_KEY: 'nope' }), /not valid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), broken)
  assert.throws(() => secrets.deleteSecret('OTHER_KEY'), /not valid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), broken)
})
