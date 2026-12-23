// importFromComputer (lib/export.mjs): a from label cut at its limit never keeps half an emoji (#6709).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exportfrom-')))
process.env.HOME = process.env.USERPROFILE = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { importFromComputer } = await import('../lib/export.mjs')

test('importFromComputer keeps a long from label whole at 80 characters', () => {
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(root, '.claude', 'CLAUDE.md'), 'Server rule\n')
  importFromComputer({ claudeMd: { text: 'New rule\n' }, from: 'f'.repeat(79) + '😀 tail' }, { home: root })
  const md = fs.readFileSync(path.join(root, '.claude', 'CLAUDE.md'), 'utf8')
  assert.ok(md.includes('From ' + 'f'.repeat(79)) && !md.includes('\ufffd'))
})
