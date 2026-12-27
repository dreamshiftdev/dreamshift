// The server and people scripts print their own header comment as their help. A fixed line range ("2,24p") went stale
// with every edit of the header: --help then ended mid-sentence or ran on into the code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const DIR = import.meta.dirname
const files = [DIR, path.join(DIR, 'server')].flatMap(d => fs.readdirSync(d, { withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(d, f.name)))
/** The command that prints the header, as the script has it. */
const PRINTS = /sed -n '2,[^']*' "\$0" \| sed (?:'[^']*'|(?:-e '[^']*' ?)+)/

test('a script that prints its header as help prints all of it, and no code', () => {
  let seen = 0
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    const cmd = PRINTS.exec(text)?.[0]
    if (!cmd) continue
    seen++
    const lines = text.split('\n').slice(1)
    const header = lines.slice(0, lines.findIndex(l => !l.startsWith('#'))).map(l => l.replace(/^# ?/, ''))
    // bash -c's second argument is $0: the script itself, without running it (most need root).
    const out = execFileSync('bash', ['-c', cmd, file], { encoding: 'utf8' })
    assert.equal(out.trimEnd(), header.join('\n').trimEnd(), path.relative(DIR, file))
  }
  assert.ok(seen >= 16, `only ${seen} scripts found: does PRINTS still match?`)
})

test('harden.sh --help says how to get back in after a lockout', () => {
  const out = execFileSync('bash', [path.join(DIR, 'server', 'harden.sh'), '--help'], { encoding: 'utf8' })
  assert.match(out, /If you lock yourself out/)
})
