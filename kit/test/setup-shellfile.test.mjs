// `taskdesk setup`: the file that gets the PATH line (lib/setup.mjs `shellFile`).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { shellFile } from '../lib/setup.mjs'

/** The file setup picks in a home that has `files`. */
function picked(files, shell) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shellfile-'))
  try {
    for (const f of files) fs.writeFileSync(path.join(home, f), '')
    return path.basename(shellFile({ home, shell }))
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
}

test('bash: the login file that is there, so a new ~/.bash_profile never switches off ~/.profile', () => {
  assert.equal(picked(['.bashrc', '.profile'], '/bin/bash'), '.profile')
  assert.equal(picked(['.bash_login', '.profile'], '/bin/bash'), '.bash_login')
  assert.equal(picked(['.bash_profile', '.bash_login', '.profile'], '/bin/bash'), '.bash_profile')
  assert.equal(picked(['.bashrc'], '/bin/bash'), '.bash_profile')
})

test('zsh, or no SHELL: ~/.zshrc', () => {
  assert.equal(picked(['.profile'], '/bin/zsh'), '.zshrc')
  assert.equal(picked(['.profile'], ''), '.zshrc')
})
