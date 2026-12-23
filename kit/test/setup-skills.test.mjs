// Setup's skill links (lib/setup.mjs linkSkills): a link the person made stays, the kit's own are renewed.
// HOME is a temp folder, nothing real is touched. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckskills-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
process.env.TASKDESK_PROFILE_DIRS = path.join(root, 'profiles')
const { linkSkills } = await import('../lib/setup.mjs')

test('a skill link of your own stays, one from where the profiles were before is renewed', () => {
  const skills = path.join(root, '.claude', 'skills')
  const acme = path.join(root, 'profiles', 'acme')
  const before = path.join(root, 'before', 'acme')
  const mine = path.join(root, 'dotfiles', 'skills', 'review')
  for (const d of [skills, mine, ...[acme, before].flatMap(p => ['review', 'deploy', 'notes'].map(s => path.join(p, 'skills', s)))]) fs.mkdirSync(d, { recursive: true })
  for (const p of [acme, before]) fs.writeFileSync(path.join(p, 'profile.json'), '{}')
  fs.symlinkSync(mine, path.join(skills, 'review'))
  fs.symlinkSync(path.join(before, 'skills', 'deploy'), path.join(skills, 'deploy'))
  fs.symlinkSync(path.join(root, 'gone', 'notes'), path.join(skills, 'notes'))
  linkSkills(['acme'])
  assert.equal(fs.readlinkSync(path.join(skills, 'review')), mine)
  assert.equal(fs.readlinkSync(path.join(skills, 'deploy')), path.join(acme, 'skills', 'deploy'))
  assert.equal(fs.readlinkSync(path.join(skills, 'notes')), path.join(acme, 'skills', 'notes'))
})
