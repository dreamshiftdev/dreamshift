// ~/.config/taskdesk/config.json holds this computer's choices, and people edit it by hand. A file that is not
// valid JSON must be left alone: setup and `chrome profiles` wrote it back as if it were empty (#4495).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckconfig-')))
const kitHome = path.join(root, '.config', 'taskdesk')
const file = path.join(kitHome, 'config.json')
const BIN = path.join(import.meta.dirname, '..', 'bin', 'taskdesk')
// Only node on the PATH: nothing the command could start reaches launchd, the Keychain or cron.
const run = args =>
  spawnSync(process.execPath, [BIN, ...args], {
    env: { HOME: root, TASKDESK_KIT_HOME: kitHome, TASKDESK_KIT_SECRETS: 'file', PATH: path.dirname(process.execPath) },
    encoding: 'utf8',
  })

test('a config.json that is not valid JSON is left alone', () => {
  const broken = '{\n  "profiles": ["team"],\n  "strict": true,\n}\n'
  fs.mkdirSync(kitHome, { recursive: true })
  fs.writeFileSync(file, broken)
  for (const args of [['setup'], ['setup', '--usage'], ['chrome', 'profiles', 'Default']]) {
    const r = run(args)
    assert.match(r.stderr, /config\.json is not valid JSON \(line 4 column 1\), so Taskdesk left it as it is\./, `${args.join(' ')}: ${r.stdout}${r.stderr}`)
    assert.equal(r.status, 1, args.join(' '))
    assert.equal(fs.readFileSync(file, 'utf8'), broken, args.join(' '))
  }
})

test.after(() => fs.rmSync(root, { recursive: true, force: true }))
