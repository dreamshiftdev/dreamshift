// Ending a child process (lib/endprocess.cjs): SIGTERM then SIGKILL, its process group, its tree on Windows, and what a
// bare saved pid gets.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { endProcess, signalGroup } from '../lib/endprocess.cjs'

const { until } = await import('../../server/testuntil.ts')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const posix = process.platform !== 'win32'

const started = (child) => new Promise((r) => child.stdout.once('data', r))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** A node that prints "ready" and runs until it is ended; `own: true` in a process group of its own. */
const idle = (opts = {}) => spawn(process.execPath, ['-e', `${opts.ignoreTerm ? "process.on('SIGTERM', () => {});" : ''} console.log('ready'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'ignore'], detached: !!opts.own })

test('endProcess: SIGTERM first; one that ignores it is killed hard after the grace time', async () => {
  const polite = idle()
  await started(polite)
  assert.equal(await endProcess(polite, { graceMs: 5000 }), 'ended')
  assert.equal(polite.signalCode, 'SIGTERM')

  const stubborn = idle({ ignoreTerm: true })
  await started(stubborn)
  const at = Date.now()
  assert.equal(await endProcess(stubborn, { graceMs: 200 }), 'killed')
  assert.equal(stubborn.signalCode, 'SIGKILL')
  assert.ok(Date.now() - at < 1000, 'killed hard right after the grace time')
  // Already ended: nothing more to wait for.
  const t = Date.now()
  assert.equal(await endProcess(stubborn, { graceMs: 5000 }), 'ended')
  assert.ok(Date.now() - t < 100)
})

test('endProcess asked: no SIGTERM, the child ends its own way; SIGKILL only once the grace time is over', async () => {
  // It quits when its stdin closes (the "ask"), like a helper told to stop.
  const helper = spawn(process.execPath, ['-e', "process.stdin.on('end', () => process.exit(0)); process.stdin.resume(); console.log('ready')"], { stdio: ['pipe', 'pipe', 'ignore'] })
  await started(helper)
  helper.stdin.end()
  assert.equal(await endProcess(helper, { graceMs: 5000, asked: true }), 'ended')
  assert.equal(helper.exitCode, 0)
  assert.equal(helper.signalCode, null)

  const deaf = idle({ ignoreTerm: true })
  await started(deaf)
  assert.equal(await endProcess(deaf, { graceMs: 200, asked: true }), 'killed')
  assert.equal(deaf.signalCode, 'SIGKILL')
})

test('endProcess with group: the whole process group goes, also a child of it; graceMs 0 kills at once', { skip: !posix }, async () => {
  const parent = spawn('bash', ['-c', 'sleep 30 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const grandchild = Number(String(await started(parent)).trim())
  assert.ok(alive(grandchild))
  assert.equal(await endProcess(parent, { graceMs: 0, group: true }), 'killed')
  assert.equal(parent.signalCode, 'SIGKILL')
  await until('its child went with the group', () => !alive(grandchild), 1000)
})

test('signalGroup: a process without a group of its own gets the signal itself', async () => {
  const child = idle()
  await started(child)
  const gone = new Promise((r) => child.once('exit', r))
  assert.equal(signalGroup(child, 'SIGTERM'), true)
  await gone
  assert.equal(child.signalCode, 'SIGTERM')
})

test('signalGroup with a bare pid: only its group gets the signal, signal 0 only asks, never the pid alone', { skip: !posix }, async () => {
  const leader = idle({ own: true })
  await started(leader)
  const gone = new Promise((r) => leader.once('exit', r))
  assert.equal(signalGroup({ pid: leader.pid }, 0), true, 'the group is there')
  assert.equal(leader.signalCode, null, 'signal 0 only asked')
  assert.equal(signalGroup({ pid: leader.pid }, 'SIGTERM'), true)
  await gone
  assert.equal(leader.signalCode, 'SIGTERM')
  await until('the group is gone', () => !signalGroup({ pid: leader.pid }, 0), 1000)

  // A pid that leads no group (by now maybe another program's process) is left alone: false, and it still runs.
  const other = idle()
  await started(other)
  assert.equal(signalGroup({ pid: other.pid }, 'SIGTERM'), false)
  assert.equal(signalGroup({ pid: other.pid }, 0), false)
  assert.ok(alive(other.pid))
  other.kill('SIGKILL')
})

test('signalGroup on Windows: the child\'s whole tree through taskkill; a bare pid and signal 0 get nothing', () => {
  const calls = []
  const execFile = (file, args) => calls.push([file, ...args])
  const killed = []
  const child = { pid: 4242, kill: (s) => (killed.push(s), true) }
  assert.equal(signalGroup(child, 'SIGTERM', { platform: 'win32', execFile }), true)
  assert.deepEqual(calls, [['taskkill', '/pid', '4242', '/T', '/F']])
  assert.deepEqual(killed, [])
  assert.equal(signalGroup({ pid: 4242 }, 'SIGTERM', { platform: 'win32', execFile }), false)
  assert.equal(signalGroup(child, 0, { platform: 'win32', execFile }), false)
  assert.equal(calls.length, 1)
  // No pid (it never started): the child itself.
  assert.equal(signalGroup({ kill: child.kill }, 'SIGKILL', { platform: 'win32', execFile }), true)
  assert.deepEqual(killed, ['SIGKILL'])
})

test('endProcess with group on Windows ends the tree, and the SIGKILL step once more if it is still there', async () => {
  const calls = []
  const execFile = (file, args) => calls.push(args.join(' '))
  const child = { pid: 7, exitCode: null, signalCode: null, kill: () => true, once() {}, off() {} }
  assert.equal(await endProcess(child, { graceMs: 10, group: true, platform: 'win32', execFile }), 'killed')
  assert.deepEqual(calls, ['/pid 7 /T /F', '/pid 7 /T /F'])
})

test('the desktop app\'s copy is the same file, byte for byte', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'endprocess.cjs'), 'utf8'), fs.readFileSync(path.join(ROOT, 'kit', 'lib', 'endprocess.cjs'), 'utf8'))
})
