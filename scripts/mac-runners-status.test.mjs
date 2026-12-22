// scripts/mac-runners/status.sh: the label mac-runner:ready sends master's iOS builds to a team Mac (ios.yml). It must
// come off when the runners cannot be read, or builds keep going to a Mac that may be gone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./mac-runners/status.sh', import.meta.url))

// A home with stand-ins for `taskdesk` and `gh` ahead on PATH. `gh api` prints IDLE or fails with API=down,
// `taskdesk secret get` fails with TOKEN=missing, and every gh call is written to $HOME/calls.
function server() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mac-runners-'))
  const bin = path.join(home, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'taskdesk'), '#!/usr/bin/env bash\n[ "${TOKEN:-}" = missing ] && { echo "no such key" >&2; exit 1; }\necho token\n', { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'gh'), [
    '#!/usr/bin/env bash',
    'echo "$*" >> "$HOME/calls"',
    'if [ "$1" = api ]; then',
    '  [ "${API:-}" = down ] && { echo "gh: Bad credentials (HTTP 401)" >&2; exit 1; }',
    '  printf "%s\\n" "${IDLE:-}"',
    'fi',
    'exit 0',
    '',
  ].join('\n'), { mode: 0o755 })
  const state = path.join(home, '.local/state/taskdesk-mac-runners')
  return {
    run(env = {}) {
      fs.rmSync(path.join(home, 'calls'), { force: true })
      const r = spawnSync('bash', [SCRIPT], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8' })
      const calls = fs.existsSync(path.join(home, 'calls')) ? fs.readFileSync(path.join(home, 'calls'), 'utf8').trim().split('\n') : []
      return {
        status: r.status,
        label: fs.readFileSync(path.join(state, 'label'), 'utf8').trim(),
        last: fs.readFileSync(path.join(state, 'last'), 'utf8').trim(),
        edits: calls.filter(c => c.startsWith('issue edit')),
        reads: calls.filter(c => c.startsWith('api')),
      }
    },
  }
}

test('an idle Mac puts the label on, and a second run with the same answer changes nothing', () => {
  const s = server()
  const first = s.run({ IDLE: 'mac-one' })
  assert.equal(first.status, 0)
  assert.equal(first.label, 'ready')
  assert.deepEqual(first.edits, ['issue edit 975 -R dreamshiftdev/dreamshift --add-label mac-runner:ready'])
  const second = s.run({ IDLE: 'mac-one' })
  assert.deepEqual([second.status, second.label, second.edits], [0, 'ready', []])
})

test('no idle Mac takes the label off', () => {
  const s = server()
  s.run({ IDLE: 'mac-one' })
  const r = s.run({ IDLE: '' })
  assert.equal(r.status, 0)
  assert.equal(r.label, 'off')
  assert.deepEqual(r.edits, ['issue edit 975 -R dreamshiftdev/dreamshift --remove-label mac-runner:ready'])
})

test('a failed read of the runners takes the label off, and the run fails', () => {
  const s = server()
  s.run({ IDLE: 'mac-one' })
  const r = s.run({ IDLE: 'mac-one', API: 'down' })
  assert.equal(r.status, 1)
  assert.equal(r.label, 'off')
  assert.deepEqual(r.edits, ['issue edit 975 -R dreamshiftdev/dreamshift --remove-label mac-runner:ready'])
  assert.match(r.last, /off idle= \(read failed\)$/)
})

test('a missing token takes the label off without asking GitHub for the runners, and the run fails', () => {
  const s = server()
  s.run({ IDLE: 'mac-one' })
  const r = s.run({ IDLE: 'mac-one', TOKEN: 'missing' })
  assert.equal(r.status, 1)
  assert.equal(r.label, 'off')
  assert.deepEqual(r.reads, [])
  assert.deepEqual(r.edits, ['issue edit 975 -R dreamshiftdev/dreamshift --remove-label mac-runner:ready'])
})

test('a read that keeps failing edits the label once, fails every time, and the label comes back with the next good read', () => {
  const s = server()
  s.run({ IDLE: 'mac-one' })
  s.run({ API: 'down' })
  const again = s.run({ API: 'down' })
  assert.deepEqual([again.status, again.label, again.edits], [1, 'off', []])
  const back = s.run({ IDLE: 'mac-one' })
  assert.deepEqual([back.status, back.label], [0, 'ready'])
  assert.deepEqual(back.edits, ['issue edit 975 -R dreamshiftdev/dreamshift --add-label mac-runner:ready'])
})
