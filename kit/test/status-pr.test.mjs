import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/dreamshift', import.meta.url))

test('status add saves PR numbers and leaves the file alone on invalid input', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-status-pr-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const file = path.join(home, 'coordinator', 'STATUS.json')
  const env = { ...process.env, HOME: home, USERPROFILE: home, DREAMSHIFT_KIT_HOME: home, DREAMSHIFT_DATA: home, DREAMSHIFT_KIT_SECRETS: 'file' }
  const add = (...pr) => spawnSync(process.execPath, [CLI, 'status', 'add', 'progress', 'Fix login', ...pr], { encoding: 'utf8', env })

  for (const value of ['42', '#42']) {
    const result = add('--pr', value)
    assert.equal(result.status, 0, result.stderr)
  }
  const saved = fs.readFileSync(file, 'utf8')
  assert.deepEqual(JSON.parse(saved).inProgress.map((it) => it.pr), [42, 42])

  for (const args of [['--pr', 'bogus'], ['--pr', 'https://github.com/example/app/pull/42']]) {
    const result = add(...args)
    assert.equal(result.status, 1, args.join(' '))
    assert.match(result.stderr, /--pr takes a pull request number/)
    assert.equal(fs.readFileSync(file, 'utf8'), saved)
  }
})
