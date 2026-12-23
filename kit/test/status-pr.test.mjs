// `taskdesk status add … --pr`: 42, #42 and a pull request link are kept (a link also names its repository); anything
// else is refused, never saved as null (#6284).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const STATUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'status.mjs')

// statusCommand resolves STATUS.json under TASKDESK_KIT_HOME (read at module load), so run it in a subprocess.
function home() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpr-')))
  const dir = path.join(root, 'coord')
  fs.mkdirSync(path.join(root, 'kit'), { recursive: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(root, 'kit', 'config.json'), JSON.stringify({ coordinatorDir: dir }))
  fs.writeFileSync(path.join(dir, 'STATUS.json'), '{}')
  return root
}

function add(root, o) {
  const code = `import { statusCommand } from ${JSON.stringify('file://' + STATUS.replace(/\\/g, '/'))}; statusCommand(['add', 'progress', 'Fix it'], ${JSON.stringify(o)})`
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    env: { ...process.env, HOME: root, USERPROFILE: root, TASKDESK_KIT_HOME: path.join(root, 'kit') },
  })
}

const saved = root => JSON.parse(fs.readFileSync(path.join(root, 'coord', 'STATUS.json'), 'utf8')).inProgress ?? []

test('--pr takes 42, #42 and a pull request link', () => {
  const root = home()
  try {
    for (const [pr, want] of [
      ['42', { pr: 42 }],
      ['#42', { pr: 42 }],
      ['https://github.com/acme/app/pull/43', { pr: 43, repo: 'acme/app' }],
      ['https://github.com/acme/app/pull/44/files', { pr: 44, repo: 'acme/app' }],
    ]) {
      const r = add(root, { pr })
      assert.equal(r.status, 0, r.stderr)
      const it = saved(root).at(-1)
      assert.equal(it.pr, want.pr, pr)
      assert.equal(it.repo, want.repo, pr)
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('--repo wins over the link, and a bad --pr is refused with what it takes', () => {
  const root = home()
  try {
    assert.equal(add(root, { pr: 'https://github.com/acme/app/pull/43', repo: 'me/mine' }).status, 0)
    assert.equal(saved(root).at(-1).repo, 'me/mine')
    for (const bad of ['abc', 'PR-x', true, '0', 'https://example.com/pull/3']) {
      const r = add(root, { pr: bad })
      assert.notEqual(r.status, 0, String(bad))
      assert.match(r.stderr, /--pr takes a pull request number/)
    }
    assert.equal(saved(root).length, 1, 'nothing saved for a bad value')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
