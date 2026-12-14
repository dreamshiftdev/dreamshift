// TASKDESK_AUTO_UPDATE=0 on install-server.sh keeps a server's automatic updates off for good: the choice is kept in
// /etc/taskdesk/auto-update (scripts/auto-update.sh), because every update runs install-server.sh again without the
// variable. The helper runs for real against temp files; both scripts are checked to use it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url))
const HELPER = path.join(SCRIPTS, 'auto-update.sh')
const read = (name) => fs.readFileSync(path.join(SCRIPTS, name), 'utf8')

/** Runs td_auto_update on a file with TASKDESK_AUTO_UPDATE set to env (undefined = unset). */
function choice(file, env) {
  const e = { ...process.env }
  delete e.TASKDESK_AUTO_UPDATE
  if (env !== undefined) e.TASKDESK_AUTO_UPDATE = env
  const r = spawnSync('bash', ['-c', `set -euo pipefail; . "${HELPER}"; td_auto_update "$1"`, '_', file], { env: e, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  // Nothing on stderr either (a missing file is the usual server): update-server.sh --auto keeps any output as last.log.
  assert.equal(r.stderr, '', `stderr with TASKDESK_AUTO_UPDATE=${env ?? '(unset)'}`)
  return r.stdout.trim()
}
const content = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)

test('the variable decides and is kept; without it the kept choice decides (no file = on)', () => {
  const cases = [
    // [variable, file before, printed, file after]
    ['0', null, 'off', 'off\n'],
    ['0', 'off\n', 'off', 'off\n'],
    ['0', 'something\n', 'off', 'off\n'],
    ['1', null, 'on', null],
    ['1', 'off\n', 'on', null],
    ['1', 'something\n', 'on', null],
    [undefined, null, 'on', null],
    [undefined, 'off\n', 'off', 'off\n'],
    [undefined, ' off \r\n', 'off', ' off \r\n'],
    [undefined, 'something\n', 'on', 'something\n'],
    ['', 'off\n', 'off', 'off\n'],
  ]
  for (const [env, before, printed, after] of cases) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-auto-update-')), 'auto-update')
    if (before !== null) fs.writeFileSync(file, before)
    const label = `TASKDESK_AUTO_UPDATE=${env ?? '(unset)'}, file ${JSON.stringify(before)}`
    assert.equal(choice(file, env), printed, label)
    assert.equal(content(file), after, label)
  }
})

test('an install with the variable 0 is still off on the next run without it, until a run with 1', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-auto-update-')), 'etc/auto-update')
  assert.equal(choice(file, '0'), 'off', 'a missing folder is made')
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '644')
  assert.equal(choice(file), 'off', 'update-server.sh runs install-server.sh again without the variable')
  assert.equal(choice(file), 'off')
  assert.equal(choice(file, '1'), 'on')
  assert.equal(choice(file), 'on')
})

test('a choice that cannot be saved, or a folder in the file\'s place, still prints on or off and the script goes on', () => {
  // The way both scripts call it: X="$(td_auto_update f)" under set -euo pipefail, then more lines that must run.
  const run = (file, env) => {
    const e = { ...process.env }
    delete e.TASKDESK_AUTO_UPDATE
    if (env !== undefined) e.TASKDESK_AUTO_UPDATE = env
    const r = spawnSync('bash', ['-c', `set -euo pipefail; . "${HELPER}"; X="$(td_auto_update "$1")"; printf '%s.' "$X"; echo next`, '_', file], { env: e, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stderr, '')
    return r.stdout.trim()
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-auto-update-'))
  fs.writeFileSync(path.join(dir, 'plain'), '')
  assert.equal(run(path.join(dir, 'plain/auto-update'), '0'), 'off.next', 'its folder cannot be made')
  fs.mkdirSync(path.join(dir, 'folder'))
  assert.equal(run(path.join(dir, 'folder'), '1'), 'on.next', 'rm cannot remove it')
  assert.equal(run(path.join(dir, 'folder')), 'on.next', 'it cannot be read as text')
  assert.equal(run(path.join(dir, 'folder'), '0'), 'off.next', 'off cannot be written into it')
})

test('install-server.sh keeps the choice and sets the deploy checkout up whether updates are on or off', () => {
  const src = read('install-server.sh')
  assert.match(src, /^\. "\$ROOT\/scripts\/auto-update\.sh"$/m)
  assert.match(src, /^AUTO_UPDATE="\$\(td_auto_update "\$ETC\/auto-update"\)"$/m)
  assert.doesNotMatch(src, /\$\{TASKDESK_AUTO_UPDATE:-1\}/, 'the variable alone no longer decides')
  // The step from its heading to the next one: UPD_DIR is worked out before the choice is looked at, and only the
  // update units depend on it (the people, security and dictation units below need UPD_DIR either way).
  const step = src.slice(src.indexOf('step "Automatic updates"'), src.indexOf('step "Adding people from the app"'))
  const lines = step.split('\n')
  const at = (re) => lines.findIndex((l) => re.test(l))
  const choose = at(/^\s*if \[ "\$AUTO_UPDATE" = off \]; then$/)
  assert.ok(choose > 0, 'the step branches on the kept choice')
  assert.ok(at(/^UPD_DIR=""$/) < choose, 'UPD_DIR starts empty at the top level of the step')
  assert.ok(at(/^\s+UPD_DIR="\$ROOT"$/) < choose, 'a root-owned checkout is used before the branch')
  assert.ok(at(/^\s+UPD_DIR=\/opt\/taskdesk-deploy$/) < choose, 'the deploy clone is made before the branch')
  assert.ok(at(/enable --now taskdesk-update\.timer/) > choose, 'only the update units depend on the choice')
})

test('update-server.sh does not set the update timer up on a server that turned it off', () => {
  const src = read('update-server.sh')
  assert.match(src, /^AUTO_UPDATE_FILE="\$\{TASKDESK_AUTO_UPDATE_FILE:-\/etc\/taskdesk\/auto-update\}"$/m)
  assert.match(src, /^\. "\$ROOT\/scripts\/auto-update\.sh"$/m)
  assert.match(src, /^AUTO_UPDATE="\$\(td_auto_update "\$AUTO_UPDATE_FILE"\)"$/m)
  const setUp = src.split('\n').find((l) => l.includes('! -f /etc/systemd/system/taskdesk-update.timer'))
  assert.match(setUp, /\[ "\$AUTO_UPDATE" = on \]/, 'the "set them up" install runs only when updates are on')
})

test('update-server.sh works out the choice on every run, before any line uses it or runs install-server.sh', () => {
  // Under set -u a use above it stops every run with "unbound variable"; inside a branch it would be unset on the others.
  const lines = read('update-server.sh').split('\n')
  const set = lines.findIndex((l) => l === 'AUTO_UPDATE="$(td_auto_update "$AUTO_UPDATE_FILE")"')
  assert.ok(set > 0, 'set at the top level of the script')
  const uses = lines.flatMap((l, i) => (/\$AUTO_UPDATE\b(?!_)|\$\{AUTO_UPDATE[}:]|scripts\/install-server\.sh"/.test(l) && !l.trimStart().startsWith('#') ? [i] : []))
  assert.ok(uses.length >= 3, `found the uses: ${uses.map((i) => i + 1)}`)
  for (const i of uses) assert.ok(i > set, `line ${i + 1} comes before the choice (line ${set + 1}): ${lines[i].trim()}`)
})
