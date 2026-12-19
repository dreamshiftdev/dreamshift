// Kit hooks (lib/hooks.mjs): setup with no active profile must keep the hooks a person has.
// HOME is a temp folder, nothing real is touched. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckhooks-')))
process.env.HOME = root
process.env.USERPROFILE = root // os.homedir() on Windows
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const { applyHooks, setupHooks, installed, cuaBackgroundMatcher } = await import('../lib/hooks.mjs')
const settingsFile = path.join(root, '.claude', 'settings.json')
const handMade = { type: 'command', command: 'echo mine' }

function reset() {
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [handMade] }] } }))
}

test('no active profile: setup keeps the hooks set by hand', () => {
  reset()
  applyHooks(['no-ai-attribution', 'pinned-installs'])
  const lines = setupHooks([])
  assert.ok(installed('no-ai-attribution'))
  assert.ok(installed('pinned-installs'))
  assert.match(lines[0], /hooks unchanged.*no-ai-attribution, pinned-installs/)
  assert.ok(setupHooks(undefined).length)
  assert.ok(installed('pinned-installs'))
})

test('an active profile still decides: hooks it does not list go, hand-made ones stay', () => {
  reset()
  applyHooks(['no-ai-attribution', 'status-reminder'])
  setupHooks(['team'])
  assert.ok(installed('pinned-installs'))
  assert.ok(installed('status-reminder'))
  const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
  assert.ok(s.hooks.PreToolUse.some(g => g.hooks.some(h => h.command === 'echo mine')))
  setupHooks(['no-hooks-profile'])
  assert.ok(!installed('no-ai-attribution'))
})

test('cua-background looks at Bash and chrome-devtools only on a Mac', () => {
  assert.equal(cuaBackgroundMatcher('darwin'), 'mcp__cua.*|mcp__chrome-devtools__.*|Bash')
  for (const p of ['linux', 'win32']) assert.equal(cuaBackgroundMatcher(p), 'mcp__cua.*')
})

test('a hook of your own with the same file name as a kit hook stays; the kit\'s from another place is replaced', () => {
  // Your own PreCompact hook in ~/.claude/hooks, and a copy of the attribution check of your own.
  const ownCompact = { type: 'command', command: `node ${root}/.claude/hooks/pre-compact.mjs` }
  const ownCheck = { type: 'command', command: `'/usr/local/bin/node' '${root}/scripts/no-ai-attribution.mjs'` }
  // The kit's own entry from where it was before (another checkout, an earlier AppImage mount).
  const oldKit = { type: 'command', command: `'/usr/bin/node' '/tmp/.mount_TaskdeAAAAAA/resources/service/kit/hooks/no-ai-attribution.mjs'` }
  fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { PreCompact: [{ hooks: [ownCompact] }], PreToolUse: [{ matcher: 'Bash|mcp__.*', hooks: [ownCheck, oldKit] }] } }))
  assert.ok(!installed('pre-compact'))
  assert.ok(installed('no-ai-attribution'))
  applyHooks(['no-ai-attribution'])
  let s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
  assert.deepEqual(s.hooks.PreCompact, [{ hooks: [ownCompact] }])
  const pre = s.hooks.PreToolUse.flatMap(g => g.hooks.map(h => h.command))
  assert.equal(pre.filter(c => c === ownCheck.command).length, 1)
  assert.equal(pre.filter(c => /no-ai-attribution\.mjs/.test(c)).length, 2, 'yours and the kit\'s one, the old kit entry is gone')
  assert.ok(!pre.includes(oldKit.command))
  // No profile lists them any more: only the kit's go.
  applyHooks([])
  s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
  assert.deepEqual(s.hooks, { PreCompact: [{ hooks: [ownCompact] }], PreToolUse: [{ matcher: 'Bash|mcp__.*', hooks: [ownCheck] }] })
})
