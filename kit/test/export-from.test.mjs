// Import from the computer (lib/export.mjs importFromComputer): a long `from` label stays whole in the CLAUDE.md
// heading and the part detail. Temp HOME, file key store; no real user files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckexport-from-')))
process.env.HOME = root
process.env.USERPROFILE = root
process.env.XDG_CONFIG_HOME = path.join(root, '.config')
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { importFromComputer } = await import('../lib/export.mjs')
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/

test('importFromComputer keeps a long from label whole at 80 characters', () => {
  const home = path.join(root, 'home')
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '# Mine\n')
  const from = `${'f'.repeat(79)}\u{1F600} tail`
  const r = importFromComputer({ claudeMd: { text: 'New rule\n' }, from }, { home, now: new Date('2026-12-21T00:00:00Z') })
  assert.equal(r.parts.claudeMd.state, 'done')
  assert.ok(r.parts.claudeMd.detail.includes(`From ${'f'.repeat(79)}`))
  assert.ok(!LONE.test(r.parts.claudeMd.detail))
  assert.ok(!LONE.test(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8')))
})
