'use strict'
// Ending a child process: the one way the service, the kit, the scripts and the desktop app stop a process they
// started.
//
// - `signalGroup` signals a child spawned `detached` together with its process group (a child of it holds its pipes
//   too), else, where there is none (a group already gone), the child alone. On Windows, which has no process groups,
//   any signal ends the child's whole tree (`taskkill /T /F`). A bare saved pid (`{ pid }`, no `kill`: a dev server
//   started before a restart) gets the group only, never the pid alone, which may be another program's by now; on
//   Windows it gets nothing. Signal 0 only asks whether the group is still there. True when something got the signal;
//   never throws.
// - `endProcess` asks first and kills later: SIGTERM, then SIGKILL once `graceMs` passed without its exit (`graceMs: 0`:
//   SIGKILL at once; `asked`: the child was already asked its own way, Browser.close, stdin closed, a stop message, so
//   only the SIGKILL follows). `group`: through `signalGroup`. It resolves when the child exited (at once for one that
//   already ended), and `graceMs` + 1 s after the stop at the latest: a wrapper that never says it ended, or a process
//   that never started, never holds up its caller for long. 'killed' when it needed the SIGKILL, else 'ended'.
//
// One copy for the kit, the service and the scripts (kit/lib) and one for the desktop app (electron/endprocess.cjs,
// the app ships only electron/): the two files are the same, byte for byte (kit/test/endprocess.test.mjs). No
// dependencies, CommonJS so both can load it.

const childProcess = require('node:child_process')

function signalGroup(child, signal, opts = {}) {
  const pid = child && child.pid
  const canKill = !!(child && typeof child.kill === 'function')
  if ((opts.platform || process.platform) === 'win32') {
    if (!canKill || signal === 0) return false
    if (pid) {
      try {
        ;(opts.execFile || childProcess.execFile)('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {})
        return true
      } catch {
        // taskkill missing: the child alone below
      }
    }
    try {
      return child.kill(signal)
    } catch {
      return false
    }
  }
  try {
    if (!pid) throw new Error('no group')
    process.kill(-pid, signal)
    return true
  } catch {
    if (!canKill || signal === 0) return false
    try {
      return child.kill(signal)
    } catch {
      return false // gone
    }
  }
}

function endProcess(child, opts) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve('ended')
  let killed = false
  const send = (signal) => {
    if (opts.group) signalGroup(child, signal, opts)
    else if (child.exitCode === null && child.signalCode === null) child.kill(signal)
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(hard)
      clearTimeout(cap)
      child.off('exit', done)
      resolve(killed ? 'killed' : 'ended')
    }
    const hard = setTimeout(() => {
      killed = true
      send('SIGKILL')
    }, opts.graceMs)
    const cap = setTimeout(done, opts.graceMs + 1000)
    child.once('exit', done)
    if (opts.graceMs > 0 && !opts.asked) send('SIGTERM')
  })
}

module.exports = { signalGroup, endProcess }
