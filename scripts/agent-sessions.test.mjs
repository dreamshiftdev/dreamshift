// scripts/agent-sessions.sh: the update's check for running agent sessions of the Mac's service, with stubs for
// launchctl and pgrep (the service's pid, and a session that ends after a few checks).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const HELPER = path.join(import.meta.dirname, 'agent-sessions.sh')

/** A folder with stub launchctl and pgrep: the service is `svc` ("-" = loaded, not running); a session runs for `busy` checks. */
function stubs({ svc = '4242', busy = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sessions-'))
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'launchctl'), `#!/bin/sh\nprintf 'PID\\tStatus\\tLabel\\n${svc}\\t0\\tdev.taskdesk.service\\n77\\t0\\tdev.taskdesk.update\\n'\n`, { mode: 0o755 })
  // Records its arguments; exits 0 (a session found) while the counter is above zero.
  fs.writeFileSync(
    path.join(bin, 'pgrep'),
    `#!/bin/sh\necho "$*" >> "${dir}/pgrep.args"\nn=$(cat "${dir}/busy")\n[ "$n" -gt 0 ] || exit 1\necho $((n - 1)) > "${dir}/busy"\nexit 0\n`,
    { mode: 0o755 },
  )
  fs.writeFileSync(path.join(dir, 'busy'), String(busy))
  const sh = (script) => spawnSync('bash', ['-c', `. "${HELPER}"; ${script}`], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TASKDESK_SESSION_POLL: '0.05' }, encoding: 'utf8' })
  const args = () => (fs.existsSync(path.join(dir, 'pgrep.args')) ? fs.readFileSync(path.join(dir, 'pgrep.args'), 'utf8') : '')
  return { sh, args }
}

test('a session under the service counts; none, or no running service, does not', () => {
  let s = stubs({ busy: 1 })
  assert.equal(s.sh('td_sessions_running').status, 0)
  assert.match(s.args(), /^-P 4242 -f \(\^\|\/\)claude $/m, 'children of the service only')
  s = stubs({ busy: 0 })
  assert.equal(s.sh('td_sessions_running').status, 1)
  s = stubs({ svc: '-', busy: 5 })
  assert.equal(s.sh('td_sessions_running').status, 1)
  assert.equal(s.args(), '', 'no service pid: pgrep is not asked')
})

test('the wait before the restart: until no session runs, at most until the deadline', () => {
  let s = stubs({ busy: 3 })
  const later = 'echo $(( $(date +%s) + 60 ))'
  assert.equal(s.sh(`td_wait_sessions "$(${later})"`).status, 0, 'the session ended')
  assert.equal(s.args().trim().split('\n').length, 4, 'checked until it was gone')
  s = stubs({ busy: 1000 })
  assert.equal(s.sh('td_wait_sessions "$(( $(date +%s) + 1 ))"').status, 1, 'still running at the deadline')
  s = stubs({ busy: 0 })
  assert.equal(s.sh('td_wait_sessions 0').status, 0, 'none: no wait at all')
})
