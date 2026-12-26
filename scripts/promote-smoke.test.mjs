import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a new beta needs a direct upgrade check only with the default token', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'promote-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const tag = 'v1.2.0-beta.3', sha = 'a'.repeat(40)
  const plan = { to: 'beta', tag, sha, prerelease: true, version: '1.2.0', commits: [], review: { tag, sha, text: 'Test release' } }
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan))
  writeFileSync(join(dir, 'gh'), '#!/bin/sh\n[ "$1 $2" = "release create" ]\n', { mode: 0o755 })
  for (const token of ['true', 'false']) {
    const output = join(dir, token)
    writeFileSync(output, '')
    execFileSync(process.execPath, ['scripts/promote.mjs', 'release'], {
      env: { PATH: dir, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, USING_GITHUB_TOKEN: token },
    })
    assert.equal(readFileSync(output, 'utf8'), token === 'true' ? `smoke_beta=${tag}\nsmoke_sha=${sha}\n` : '')
  }
})
