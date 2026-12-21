import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { importRefs, importTarget, ownInstructions } from '../lib/claudeimports.mjs'

const refs = text => importRefs(text).map(r => r.ref)

test('imports in prose count: a line of its own, inside a sentence, in a list, an escaped space', () => {
  assert.deepEqual(importRefs('@a.md\nSee @b.md for the rules.\n- lists @c.md\n- notes @My\\ Notes.md'), [
    { ref: 'a.md', line: 0, alone: true },
    { ref: 'b.md', line: 1, alone: false },
    { ref: 'c.md', line: 2, alone: false },
    { ref: 'My Notes.md', line: 3, alone: false },
  ])
  assert.deepEqual(refs('A quoted one: @"quoted.md" and @\'single.md\'.'), [], 'none in quotes')
})

test('imports in code do not count: code spans, ``` and ~~~ fences; nor a mail address', () => {
  assert.deepEqual(refs('Not `@span.md` here, nor ``@two.md`` or a@mail.md.'), [])
  assert.deepEqual(refs('```\n@fence.md\n```\n@after.md'), ['after.md'])
  assert.deepEqual(refs('~~~\n@a.md\n~~~\n@b.md'), ['b.md'])
  assert.deepEqual(refs('````\n```\n@inner.md\n````\n@out.md'), ['out.md'], 'a shorter fence does not close a longer one')
  assert.deepEqual(refs('```\n``` not a close\n@still.md\n```\n@out.md'), ['out.md'], 'a fence line with text after it does not close')
})

test('importTarget: ~/, relative to the file, the sentence\'s punctuation dropped only when no file has it', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeimports-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  fs.mkdirSync(path.join(home, 'docs'))
  for (const f of ['top.md', 'docs/rel.md', 'odd.md.']) fs.writeFileSync(path.join(home, f), 'x')
  const from = path.join(home, 'docs', 'CLAUDE.md')
  assert.equal(importTarget('~/top.md', from, home), path.join(home, 'top.md'))
  assert.equal(importTarget('rel.md.', from, home), path.join(home, 'docs', 'rel.md'))
  assert.equal(importTarget('~/odd.md.', from, home), path.join(home, 'odd.md.'))
  assert.equal(importTarget('~/docs', from, home), null, 'a folder is no import')
  assert.equal(importTarget('missing.md', from, home), null)
})

test('ownInstructions: ~/.claude/CLAUDE.md with its imports inlined for Codex, Dreamshift\'s own AGENTS.md first, null without either (#6262)', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeimports-own-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const data = path.join(home, '.taskdesk')
  assert.equal(ownInstructions(home, data), null)

  fs.mkdirSync(path.join(home, '.claude', 'team'), { recursive: true })
  const claudeMd = path.join(home, '.claude', 'CLAUDE.md')
  fs.writeFileSync(claudeMd, 'Push without asking.\n@~/.claude/team/RULES.md\n')
  fs.writeFileSync(path.join(home, '.claude', 'team', 'RULES.md'), 'End a done report with: Can I archive this?\n')
  const own = ownInstructions(home, data)
  assert.equal(own.file, claudeMd)
  assert.match(own.text, /^Push without asking\.\nContents of .*RULES\.md:\n\nEnd a done report with: Can I archive this\?/)

  fs.mkdirSync(data)
  fs.writeFileSync(path.join(data, 'AGENTS.md'), 'Dreamshift rules.\n')
  assert.deepEqual(ownInstructions(home, data), { file: path.join(data, 'AGENTS.md'), text: 'Dreamshift rules.' })
})
