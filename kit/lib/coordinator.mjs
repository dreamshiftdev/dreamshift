// Coordinator (optional): one session plans and delegates to subagents, keeps a status page current and
// writes a handoff file so another session (or account) can continue. `setup --coordinator` links the
// skill in coordinator/skills (like a profile skill), starts the status page (lib/dashboard.mjs) as a
// LaunchAgent on status.localhost:<port> and creates the state folder with STATUS.json. Off by default;
// `--no-coordinator` stops the page and unlinks the skill, the state folder stays.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { agentCurrent, agentStatus, envXml, installAgent, removeAgent } from './launchd.mjs'
import { CONFIG_DIR, HOME, KIT, UPDATING, readJson, tryRun, writeJson } from './util.mjs'

export const DASH = 'com.taskdesk.kit.dashboard'
export const DASH_LOG = path.join(HOME, 'Library', 'Logs', 'taskdesk-dashboard.log')
export const DEFAULT_PORT = 5250
const SKILLS = path.join(HOME, '.claude', 'skills')
const SKILL_SRC = path.join(KIT, 'coordinator', 'skills')
const BACKUPS = path.join(CONFIG_DIR, 'backups', 'skills')

const config = () => readJson(path.join(CONFIG_DIR, 'config.json'), {})
export const stateDir = (c = config()) => c.coordinatorDir ?? path.join(CONFIG_DIR, 'coordinator')
export const statusFile = (c = config()) => path.join(stateDir(c), 'STATUS.json')
export const port = (c = config()) => c.coordinatorPort ?? DEFAULT_PORT
export const pageUrl = (c = config()) => `http://status.localhost:${port(c)}`
export const style = (c = config()) => c.coordinatorStyle ?? 'plain'
export const tilde = p => {
  const home = HOME.endsWith(path.sep) ? HOME : HOME + path.sep
  return p === HOME || p.startsWith(home) ? `~${p.slice(HOME.length)}` : p
}

/** name → folder of the skills the coordinator brings (today: subagents). */
export function coordinatorSkills() {
  const m = new Map()
  for (const s of fs.readdirSync(SKILL_SRC)) if (!s.startsWith('.')) m.set(s, path.join(SKILL_SRC, s))
  return m
}

// A hand-made skill with the same name (an earlier copy of this one) is moved out of ~/.claude/skills,
// so Claude Code never sees two. It goes to ~/.config/taskdesk/backups/skills/<name>-<time>.
export function takeOverSkills(skills) {
  for (const [name] of skills) {
    const at = path.join(SKILLS, name)
    const st = fs.lstatSync(at, { throwIfNoEntry: false })
    if (!st || (st.isSymbolicLink() && fs.readlinkSync(at).startsWith(`${KIT}/`))) continue
    fs.mkdirSync(BACKUPS, { recursive: true })
    const to = path.join(BACKUPS, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    fs.renameSync(at, to)
    console.log(`  ~ ${name}: your own copy moved to ${tilde(to)}, the kit's version replaces it`)
  }
}

/** After --no-coordinator: brings the newest moved-aside copy back, if the name is free again. */
export function restoreSkill() {
  for (const name of fs.readdirSync(SKILL_SRC)) {
    const at = path.join(SKILLS, name)
    if (fs.lstatSync(at, { throwIfNoEntry: false })) continue
    const saved = fs.existsSync(BACKUPS) ? fs.readdirSync(BACKUPS).filter(b => b.startsWith(`${name}-`)).sort() : []
    if (!saved.length) continue
    fs.renameSync(path.join(BACKUPS, saved.at(-1)), at)
    console.log(`  ~ ${name}: your own copy is back in ~/.claude/skills/${name}`)
  }
}

export const emptyStatus = () => ({
  updatedAt: new Date().toISOString(),
  updatedBy: 'taskdesk setup',
  waitingForYou: [],
  checkNow: [],
  inProgress: [],
  nextUp: [],
  notes: [],
})

const portFree = p =>
  new Promise(resolve => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)))
  })

async function answers(p) {
  for (let i = 0; i < 15; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${p}/healthz`)).ok) return true
    } catch {}
    await new Promise(r => setTimeout(r, 200))
  }
  return false
}

/** Turns the status page on or off; returns the lines setup prints. Skill linking is done by setup. */
export async function applyCoordinator(on, c) {
  const lines = []
  if (!on) {
    removeAgent(DASH)
    lines.push('- skill and status page off', `- state kept in ${tilde(stateDir(c))} (delete it by hand if you want)`)
    return lines
  }
  lines.push(`+ skill ${[...coordinatorSkills().keys()].join(', ')} (/subagents, or ask for coordinator mode)`)
  const dir = stateDir(c)
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(statusFile(c))) writeJson(statusFile(c), emptyStatus(), { mode: 0o644 })
  lines.push(`+ state: ${tilde(statusFile(c))} (taskdesk status), handoff file next to it`)
  lines.push(`+ writing style to you: ${style(c) === 'ste' ? 'ASD-STE100 Simplified Technical English (--no-ste: plain)' : 'plain (--ste: ASD-STE100 Simplified Technical English)'}`)
  if (process.platform !== 'darwin') return [...lines, '- status page: macOS only (LaunchAgent), run taskdesk dashboard serve by hand']
  const gh = tryRun('/bin/sh', ['-c', 'command -v gh']).out.trim()
  const PATH = [...new Set([gh && path.dirname(gh), '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.local', 'bin'), '/usr/bin', '/bin'].filter(Boolean))].join(':')
  const extra = `<key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>${envXml({ PATH })}`
  // Auto-update: a page that runs with the same plist stays up (the update restarts it if its code changed).
  if (UPDATING && agentCurrent(DASH, ['dashboard', 'serve'], extra, DASH_LOG)) return [...lines, `+ status page ${pageUrl(c)} (running)`]
  // Our own page may hold the port right now; stop it before checking whether someone else does.
  removeAgent(DASH)
  await new Promise(r => setTimeout(r, 300))
  if (!(await portFree(port(c)))) {
    lines.push(`! status page not started: port ${port(c)} is used by another program. Pick another: taskdesk setup --coordinator --coordinator-port ${port(c) + 1}`)
    return lines
  }
  const err = installAgent(DASH, ['dashboard', 'serve'], extra, DASH_LOG)
  if (err) lines.push(`! status page: ${err}`)
  else lines.push(`+ status page ${pageUrl(c)}${(await answers(port(c))) ? '' : ' (not answering yet, see the log)'}, log: ~/Library/Logs/${path.basename(DASH_LOG)}`)
  return lines
}

/** on, partly (chosen but skill link or page missing) or off. */
export function coordinatorState(c = config()) {
  if (!c.coordinator) return 'off'
  const linked = [...coordinatorSkills()].every(([n, src]) => {
    try {
      return fs.readlinkSync(path.join(SKILLS, n)) === src
    } catch {
      return false
    }
  })
  return linked && agentStatus(DASH) === 'loaded' && fs.existsSync(statusFile(c)) ? 'on' : 'partly'
}
