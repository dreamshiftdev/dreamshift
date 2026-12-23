// `taskdesk status add … --pr`: 42 and #42 are kept, anything else is refused, never saved as null (#6284).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const STATUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'status.mjs')

test('--pr takes 42 and #42, and refuses anything else', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpr-')))
  const dir = path.join(root, 'coord')
  fs.mkdirSync(path.join(root, 'kit'))
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(root, 'kit', 'config.json'), JSON.stringify({ coordinatorDir: dir }))
  fs.writeFileSync(path.join(dir, 'STATUS.json'), '{}')
  // statusCommand reads its folder at module load, so each call is its own process.
  const add = pr =>
    spawnSync(process.execPath, ['--input-type=module', '-e', `import { statusCommand } from ${JSON.stringify('file://' + STATUS.replace(/\\/g, '/'))}; statusCommand(['add', 'progress', 'Fix it'], { pr: ${JSON.stringify(pr)} })`], {
      encoding: 'utf8',
      env: { ...process.env, HOME: root, USERPROFILE: root, TASKDESK_KIT_HOME: path.join(root, 'kit') },
    })
  try {
    for (const ok of ['42', '#42']) assert.equal(add(ok).status, 0, ok)
    for (const bad of ['abc', true, '0', 'https://github.com/acme/app/pull/43']) assert.match(add(bad).stderr, /--pr takes a pull request number/, String(bad))
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'STATUS.json'), 'utf8')).inProgress.map(i => i.pr), [42, 42])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
