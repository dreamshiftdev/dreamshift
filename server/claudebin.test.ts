import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIN_CLAUDE, claudeNewEnough, fixedPlaces, isExecutable, parseClaudeVersion, resolveClaudeIn } from './claudebin.ts';

const has = (set: string[]) => (p: string) => set.includes(p);

test('TASKDESK_CLAUDE wins, then the fixed places, then the PATH', () => {
  const base = { env: {}, home: '/home/alex', server: false, pathVar: '/usr/bin:/home/alex/.nvm/versions/node/v22/bin' };
  assert.equal(resolveClaudeIn({ ...base, env: { TASKDESK_CLAUDE: '/opt/x/claude' }, exec: has([]) }), '/opt/x/claude');
  assert.equal(resolveClaudeIn({ ...base, exec: has(['/home/alex/.local/bin/claude', '/home/alex/.nvm/versions/node/v22/bin/claude']) }), '/home/alex/.local/bin/claude');
  // nvm, volta, bun, mise or npm: only on the PATH.
  assert.equal(resolveClaudeIn({ ...base, exec: has(['/home/alex/.nvm/versions/node/v22/bin/claude']) }), '/home/alex/.nvm/versions/node/v22/bin/claude');
  assert.equal(resolveClaudeIn({ ...base, pathVar: '/home/alex/.volta/bin:/home/alex/.bun/bin', exec: has(['/home/alex/.bun/bin/claude']) }), '/home/alex/.bun/bin/claude');
  assert.equal(resolveClaudeIn({ ...base, exec: has([]) }), null);
});

test('relative PATH entries are never used', () => {
  assert.equal(resolveClaudeIn({ env: {}, home: '/h', server: true, pathVar: '.:bin::/usr/bin', exec: has(['bin/claude', 'claude']) }), null);
});

test('the server has no Homebrew place; the computer has', () => {
  assert.ok(!fixedPlaces('/h', true).includes('/opt/homebrew/bin/claude'));
  assert.ok(fixedPlaces('/h', false).includes('/opt/homebrew/bin/claude'));
  assert.equal(fixedPlaces('/h', false)[0], '/h/.local/bin/claude');
});

test('isExecutable: a file with x, not a folder or a plain file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-claudebin-'));
  try {
    const x = path.join(dir, 'claude');
    fs.writeFileSync(x, '#!/bin/sh\n', { mode: 0o755 });
    const plain = path.join(dir, 'plain');
    fs.writeFileSync(plain, '', { mode: 0o644 });
    assert.equal(isExecutable(x), true);
    assert.equal(isExecutable(plain), false);
    assert.equal(isExecutable(dir), false);
    assert.equal(isExecutable(path.join(dir, 'none')), false);
    // The real resolver with the PATH lookup finds it there.
    assert.equal(resolveClaudeIn({ env: {}, home: '/nowhere', server: true, pathVar: dir, exec: isExecutable }), x);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('versions: read from `claude --version` and compared with the SDK minimum', () => {
  assert.deepEqual(parseClaudeVersion('2.1.282 (Claude Code)'), [2, 1, 282]);
  assert.equal(parseClaudeVersion('no version here'), null);
  assert.equal(claudeNewEnough('2.1.282 (Claude Code)'), false);
  assert.equal(claudeNewEnough(`${MIN_CLAUDE} (Claude Code)`), true);
  assert.equal(claudeNewEnough('2.1.332 (Claude Code)'), true);
  assert.equal(claudeNewEnough('2.2.0'), true);
  assert.equal(claudeNewEnough('1.9.999'), false);
  assert.equal(claudeNewEnough('2.1.1000'), true); // numbers, not text
  assert.equal(claudeNewEnough(null), true); // cannot run it to ask: leave the choice alone
});

test('an old copy that comes first is skipped for a newer one further down', () => {
  const base = { env: {}, home: '/home/alex', server: true, pathVar: '/usr/bin' };
  const ver: Record<string, string> = { '/home/alex/.local/bin/claude': '2.1.282 (Claude Code)', '/usr/bin/claude': '2.1.332 (Claude Code)' };
  const both = has(Object.keys(ver));
  assert.equal(resolveClaudeIn({ ...base, exec: both, version: (p) => ver[p] ?? null }), '/usr/bin/claude');
  // Without a version check the first one wins, as before.
  assert.equal(resolveClaudeIn({ ...base, exec: both }), '/home/alex/.local/bin/claude');
  // The same copy found in a fixed place and on the PATH is asked once.
  const asked: string[] = [];
  resolveClaudeIn({ ...base, pathVar: '/home/alex/.local/bin:/usr/bin', exec: both, version: (p) => (asked.push(p), ver[p] ?? null) });
  assert.deepEqual(asked, ['/home/alex/.local/bin/claude', '/usr/bin/claude']);
});

test('when every copy is too old the first is still returned, and a forced path is never checked', () => {
  const base = { env: {}, home: '/home/alex', server: true, pathVar: '/usr/bin' };
  const old = () => '2.1.100 (Claude Code)';
  assert.equal(resolveClaudeIn({ ...base, exec: has(['/home/alex/.local/bin/claude', '/usr/bin/claude']), version: old }), '/home/alex/.local/bin/claude');
  assert.equal(resolveClaudeIn({ ...base, env: { TASKDESK_CLAUDE: '/opt/x/claude' }, exec: has(['/usr/bin/claude']), version: () => { throw new Error('not asked'); } }), '/opt/x/claude');
  // A copy that cannot be asked (a wrapper that fails) keeps its place.
  assert.equal(resolveClaudeIn({ ...base, exec: has(['/home/alex/.local/bin/claude', '/usr/bin/claude']), version: () => null }), '/home/alex/.local/bin/claude');
});
