// Exercise the publisher against a local gh stub. No releases or Actions runs are created.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const publisher = fileURLToPath(new URL('./promote.mjs', import.meta.url))
const beta = { to: 'beta', tag: 'v1.2.0-beta.3', sha: 'a'.repeat(40), prerelease: true, version: '1.2.0', commits: [] }
const stable = { ...beta, to: 'stable', tag: 'v1.2.0', beta: beta.tag, prerelease: false }

function publish(t, plan, { fallback = true, existing = '', fail = false, reviewed = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'promote-smoke-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const output = join(dir, 'outputs')
  writeFileSync(output, '')
  const review = reviewed ? { tag: plan.tag, sha: plan.sha, text: 'Test release' } : undefined
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ ...plan, review }))
  const gh = join(dir, 'gh')
  writeFileSync(gh, `#!/bin/sh
case "$1 $2" in
  "release view") [ "$3" = "$EXISTING" ] || exit 1; echo '{}' ;;
  "release create") [ "$FAIL" = false ] || exit 1 ;;
  *) exit 2 ;;
esac
`)
  chmodSync(gh, 0o755)
  const result = spawnSync(process.execPath, [publisher, 'release'], {
    env: {
      PATH: dir, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, USING_GITHUB_TOKEN: String(fallback),
      EXISTING: existing, FAIL: String(fail),
    },
    encoding: 'utf8',
  })
  assert.equal(result.status, fail || !reviewed ? 1 : 0, result.stderr)
  if (!reviewed) assert.match(result.stderr + result.stdout, /Provide the reviewed release notes/)
  return readFileSync(output, 'utf8')
}

test('a newly published beta needs a direct smoke run only with the default token', (t) => {
  assert.equal(publish(t, beta), `smoke_beta=${beta.tag}\nsmoke_sha=${beta.sha}\n`)
  assert.equal(publish(t, beta, { fallback: false }), '')
})

test('no upgrade run on an unreviewed, repeated, failed or stable release', (t) => {
  assert.equal(publish(t, beta, { reviewed: false }), '')
  assert.equal(publish(t, beta, { existing: beta.tag }), '')
  assert.equal(publish(t, beta, { fail: true }), '')
  assert.equal(publish(t, stable), '')
})

test('a fresh beta retag after stable uses its own commit, even when stable already exists', (t) => {
  const retag = { tag: 'v1.3.0-beta.1', sha: 'b'.repeat(40), from: 'v1.2.0-beta.4' }
  assert.equal(publish(t, { ...stable, retag }, { existing: stable.tag }),
    `smoke_beta=${retag.tag}\nsmoke_sha=${retag.sha}\n`)
})
