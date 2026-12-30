// kit/lib/shellwords.mjs: the one reading of a shell command for the kit's hooks (private-scan, squash-on-base).
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { commands, gitCall, segments, words } from '../lib/shellwords.mjs'

test('words: quotes and escapes resolved, separators apart, $(…) inside double quotes stays one word', () => {
  assert.deepEqual(words(`git commit -m "a; b && c" && echo 'x y'`), ['git', 'commit', '-m', 'a; b && c', { sep: '&&' }, 'echo', 'x y'])
  assert.deepEqual(words('git reset --soft "$(git log --format="%H" -1)"'), ['git', 'reset', '--soft', '$(git log --format="%H" -1)'])
  assert.deepEqual(words('a\\ b|c'), ['a b', { sep: '|' }, 'c'])
})

test('segments: a subshell and a command substitution outside quotes are commands of their own', () => {
  assert.deepEqual(segments('(cd /x && git reset --soft origin/master)'), [['cd', '/x'], ['git', 'reset', '--soft', 'origin/master']])
  assert.deepEqual(segments('git reset --soft $(git merge-base HEAD origin/master)'), [['git', 'reset', '--soft', '$'], ['git', 'merge-base', 'HEAD', 'origin/master']])
  assert.deepEqual(segments('a;\nb'), [['a'], ['b']])
})

test('commands: cd moves the folder of what follows, assignments go, a cd to a variable keeps the folder', () => {
  const HOME = process.env.HOME
  process.env.HOME = '/home/td-alice'
  try {
    assert.deepEqual(commands('cd repo && FOO=1 git status; cd ~/x && ls; cd "$D" && pwd', '/w'), [
      { argv: ['cd', 'repo'], dir: '/w/repo' },
      { argv: ['git', 'status'], dir: '/w/repo' },
      { argv: ['cd', '~/x'], dir: '/home/td-alice/x' },
      { argv: ['ls'], dir: '/home/td-alice/x' },
      { argv: ['cd', '$D'], dir: '/home/td-alice/x' },
      { argv: ['pwd'], dir: '/home/td-alice/x' },
    ])
  } finally {
    process.env.HOME = HOME
  }
})

test('gitCall: -C against the command folder, -c and flags taken off, other commands null', () => {
  assert.deepEqual(gitCall({ argv: ['git', '-C', 'sub', '-c', 'a=b', '--no-pager', 'reset', '--soft', 'x'], dir: '/w' }), { sub: 'reset', args: ['--soft', 'x'], dir: '/w/sub' })
  assert.equal(gitCall({ argv: ['gh', 'pr', 'create'], dir: '/w' }), null)
})

test('commands and gitCall: cd --/-P, attached -C, and separate-value global git options (#8973)', () => {
  const base = path.resolve('/tmp')
  const repo = path.join(base, 'sw-repro')
  const gitDir = path.join(repo, '.git')
  assert.equal(commands('cd -- sw-repro && git status', base)[1].dir, repo)
  assert.equal(commands('cd -P sw-repro && git status', base)[1].dir, repo)
  assert.equal(commands('cd - && cd -- sw-repro && git status', base)[2].dir, repo)
  assert.deepEqual(gitCall({ argv: ['git', '-Csw-repro', 'reset', '--soft', 'origin/master'], dir: base }), {
    sub: 'reset',
    args: ['--soft', 'origin/master'],
    dir: repo,
  })
  assert.deepEqual(
    gitCall({ argv: ['git', '--git-dir', '.git', '--work-tree', 'sw-repro', 'reset', '--soft', 'origin/master'], dir: base }),
    { sub: 'reset', args: ['--soft', 'origin/master'], dir: repo },
  )
  assert.deepEqual(gitCall({ argv: ['git', '--git-dir', gitDir, '--work-tree', repo, 'reset'], dir: base }), {
    sub: 'reset',
    args: [],
    dir: repo,
  })
})
