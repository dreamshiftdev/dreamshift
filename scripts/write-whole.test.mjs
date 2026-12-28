// write_whole (scripts/server/lib.sh), the shell side of writeFileAtomic: the server scripts' status and settings files
// are replaced whole (temp file beside the target, owner and mode before the rename), a failure or a stop in the middle
// leaves the old file and no temp file, a link at the target is replaced, not followed. write_file, set_env and
// keep_setting write through it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { until } from '../server/testuntil.ts'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'lib.sh')
const tmpDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-write-whole-')))

/** Runs `script` in bash with lib.sh sourced, `input` on its stdin. */
function sh(script, env = {}, input = '') {
  return spawnSync('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; ${script}`], {
    env: { PATH: process.env.PATH, ...env },
    input,
    encoding: 'utf8',
  })
}

const mode = f => fs.statSync(f).mode & 0o777

test('the content lands whole with its mode and group, and no temp file stays', () => {
  const dir = tmpDir()
  const f = path.join(dir, 'status.json')
  let r = sh('write_whole "$F" 0640 ":$(id -g)"', { F: f }, '{"state":"done"}\n')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(f, 'utf8'), '{"state":"done"}\n')
  assert.equal(mode(f), 0o640)
  assert.equal(fs.statSync(f).gid, os.userInfo().gid)
  r = sh('printf two | write_whole "$F" 0600', { F: f })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(f, 'utf8'), 'two')
  assert.equal(mode(f), 0o600)
  assert.deepEqual(fs.readdirSync(dir), ['status.json'])
})

test('a link at the file is replaced, never followed', () => {
  const dir = tmpDir()
  const elsewhere = path.join(dir, 'elsewhere')
  fs.writeFileSync(elsewhere, 'keep')
  const f = path.join(dir, 'status.json')
  fs.symlinkSync(elsewhere, f)
  const r = sh('write_whole "$F" 0644', { F: f }, 'new')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.lstatSync(f).isFile(), true)
  assert.equal(fs.readFileSync(f, 'utf8'), 'new')
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'keep')
})

test('a write that fails leaves the old file and no temp file', () => {
  const dir = tmpDir()
  const f = path.join(dir, 'env')
  fs.writeFileSync(f, 'OLD=1\n', { mode: 0o600 })
  for (const [why, script] of [
    ['the content cannot be read', 'write_whole "$F" 0600 <"$D"'],
    ['the mode is wrong', 'write_whole "$F" 0999'],
    ['the owner is not there', 'write_whole "$F" 0600 nosuchuser-td:'],
    ['no mode', 'write_whole "$F" ""'],
  ]) {
    const r = sh(script, { F: f, D: dir }, 'NEW=1\n')
    assert.notEqual(r.status, 0, why)
    assert.equal(fs.readFileSync(f, 'utf8'), 'OLD=1\n', why)
    assert.deepEqual(fs.readdirSync(dir), ['env'], why)
  }
  const r = sh('write_whole "$F" 0644', { F: path.join(dir, 'no-folder', 'x') }, 'x')
  assert.notEqual(r.status, 0, 'a folder that is not there')
})

test('a stop in the middle of the write leaves the old file and no temp file', async () => {
  const dir = tmpDir()
  const f = path.join(dir, 'status.json')
  fs.writeFileSync(f, 'old')
  const child = spawn('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; { printf part; sleep 30; } | write_whole "$F" 0644`], {
    env: { PATH: process.env.PATH, F: f },
    detached: true,
    stdio: 'ignore',
  })
  await until('the temp file while it writes', () => fs.readdirSync(dir).length === 2, 5000)
  process.kill(-child.pid, 'SIGTERM')
  // The shell that ran it ends at once; the writer's own subshell removes its temp file a moment later.
  await until('the temp file removed', () => fs.readdirSync(dir).length === 1, 5000)
  assert.equal(fs.readFileSync(f, 'utf8'), 'old')
  assert.deepEqual(fs.readdirSync(dir), ['status.json'])
})

test('write_file and set_env write through it: the mode, only a changed file, the line replaced', () => {
  const dir = tmpDir()
  const unit = path.join(dir, 'etc', 'x.conf')
  const own = `${os.userInfo().username}:${os.userInfo().gid}`
  let r = sh('write_file "$F" 0640 "$O"; echo "changed=$CHANGED"; write_file "$F" 0640 "$O" <<<"a"; echo "changed=$CHANGED"', { F: unit, O: own }, 'a\n')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'changed=1\nchanged=0\n')
  assert.equal(fs.readFileSync(unit, 'utf8'), 'a\n')
  assert.equal(mode(unit), 0o640)
  const env = path.join(dir, 'env')
  fs.writeFileSync(env, 'A=1\nKEY=old\n', { mode: 0o644 })
  r = sh('set_env "$F" KEY new', { F: env })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '', 'never prints the value')
  assert.equal(fs.readFileSync(env, 'utf8'), 'A=1\nKEY=new\n')
  assert.equal(mode(env), 0o600)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['env', 'etc'])
})
