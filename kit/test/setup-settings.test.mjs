// ~/.claude/settings.json is the person's own file: setup and every other step that writes it leave one that does not
// parse as it is. HOME is a temp folder, `claude` a stub, and the platform is linux, so setup installs no launchd job
// and reads no Keychain. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksettings-')))
const bin = path.join(root, 'bin')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
process.env.PATH = `${bin}:/usr/bin:/bin`
const platform = value => Object.defineProperty(process, 'platform', { value })
platform('linux')

const { setup } = await import('../lib/setup.mjs')
const { applyStrict } = await import('../lib/strict.mjs')
const { applyFocus } = await import('../lib/focus.mjs')
const { applyAwake } = await import('../lib/awake.mjs')
const { applyUsage } = await import('../lib/usage.mjs')
const { applyHooks } = await import('../lib/hooks.mjs')
const { applyMcpAllowlist } = await import('../lib/mcp.mjs')
const { applyAutoCompact } = await import('../lib/compact.mjs')
const { applyPluginServers } = await import('../lib/plugins.mjs')
const { importBundle } = await import('../lib/export.mjs')
const { readClaudeSettings } = await import('../lib/util.mjs')

const file = path.join(root, '.claude', 'settings.json')
const own = { permissions: { allow: ['Bash(git *)'], deny: ['Read(./.env)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] }, env: { MY_KEY: 'k-123' } }
const trailingComma = `${JSON.stringify(own, null, 2).slice(0, -2)},\n}\n`
const comment = `// my settings\n${JSON.stringify(own, null, 2)}\n`
const write = text => fs.writeFileSync(file, text)
const read = () => fs.readFileSync(file, 'utf8')

/** Runs setup and returns what it printed. */
async function runSetup() {
  const lines = []
  const log = console.log
  console.log = (...a) => lines.push(a.join(' '))
  try {
    await setup()
  } finally {
    console.log = log
  }
  return lines.join('\n')
}

beforeEach(() => {
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
  fs.mkdirSync(path.dirname(file), { recursive: true })
})

for (const [name, text] of [['a trailing comma', trailingComma], ['a comment', comment]])
  test(`setup leaves a settings.json with ${name} as it is, says so and goes on`, async () => {
    write(text)
    const out = await runSetup()
    assert.equal(read(), text)
    assert.match(out, /== Claude Code settings\n {2}! ~\/\.claude\/settings\.json is not valid JSON.*left it as it is.*taskdesk setup/)
    assert.match(out, /== Background jobs[^]*\nDone\./)
    assert.doesNotMatch(out, /transcripts kept|k-123/)
  })

test('setup still writes a missing, an empty and a valid settings.json', async () => {
  await runSetup()
  assert.deepEqual(JSON.parse(read()), { cleanupPeriodDays: 3650 })
  write('')
  await runSetup()
  assert.deepEqual(JSON.parse(read()), { cleanupPeriodDays: 3650 })
  write(JSON.stringify(own))
  await runSetup()
  assert.deepEqual(JSON.parse(read()), { ...own, cleanupPeriodDays: 3650 })
})

test('each step that writes settings.json refuses one that does not parse', () => {
  const steps = {
    strict: () => applyStrict(false),
    focus: () => applyFocus(true),
    awake: () => {
      platform('darwin')
      try {
        applyAwake(true)
      } finally {
        platform('linux')
      }
    },
    usage: () => applyUsage(true),
    hooks: () => applyHooks(['pinned-installs']),
    mcp: () => applyMcpAllowlist([]),
    autoCompact: () => applyAutoCompact([]),
    plugins: () => applyPluginServers(),
  }
  for (const [name, step] of Object.entries(steps)) {
    write(trailingComma)
    assert.throws(step, { code: 'BAD_SETTINGS' }, name)
    assert.equal(read(), trailingComma, name)
  }
})

test('an import on the server leaves a settings.json that does not parse and reports it', () => {
  write(trailingComma)
  const lines = importBundle({ person: 'alice', port: 18901, settings: { model: 'opus' } }, { plugins: false })
  assert.equal(read(), trailingComma)
  assert.ok(lines.some(l => /✗ settings: model: ~\/\.claude\/settings\.json is not valid JSON/.test(l)), lines.join('\n'))
})

test('the message names the place, never the content (env may hold keys)', () => {
  write('{ "env": { "MY_KEY": k-123 } }')
  assert.throws(() => readClaudeSettings(file), err => !err.message.includes('k-123') && err.message.startsWith('~/.claude/settings.json is not valid JSON'))
  write(trailingComma)
  assert.throws(() => readClaudeSettings(file), /\(line \d+ column \d+\)/)
})
