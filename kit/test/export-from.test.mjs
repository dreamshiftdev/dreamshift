// importFromComputer (lib/export.mjs): text cut at a limit never keeps half an emoji.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exportfrom-')))
process.env.HOME = root
process.env.XDG_CONFIG_HOME = path.join(root, '.config')
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { importFromComputer } = await import('../lib/export.mjs')

const lone = s => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s)

test('importFromComputer keeps a long from label whole at 80 characters', () => {
  const home = fs.mkdtempSync(path.join(root, 'home-'))
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'Server rule\n')
  const r = importFromComputer({ claudeMd: { text: 'New rule\n' }, from: 'f'.repeat(79) + '😀 tail' }, { home })
  assert.equal(r.parts.claudeMd.state, 'done')
  const md = fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8')
  assert.ok(!md.includes('\ufffd'), 'no broken character in the imported CLAUDE.md')
  assert.ok(md.includes('f'.repeat(79)))
})

test('importFromComputer keeps a failed part\'s error line whole at 300 characters', () => {
  const home = fs.mkdtempSync(path.join(root, 'home-'))
  // memory as a non-array claudeFiles object makes the part throw with this message
  const bad = { claudeFiles: 'x'.repeat(0) }
  Object.defineProperty(bad, 'claudeFiles', {
    get() {
      throw new Error('e'.repeat(299) + '😀 tail')
    },
  })
  const r = importFromComputer({ memory: bad }, { home })
  assert.equal(r.parts.memory.state, 'failed')
  assert.ok(!lone(r.parts.memory.detail))
  assert.equal(r.parts.memory.detail, 'e'.repeat(299))
})
