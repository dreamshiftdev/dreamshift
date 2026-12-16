import { test } from 'node:test'
import assert from 'node:assert/strict'
import { affected } from './affected-tests.mjs'
import { modeTests } from './mode-tests.mjs'

const files = {
  '/r/server/a.ts': 'export const a = 1',
  '/r/server/b.ts': "import { a } from './a.ts'",
  '/r/server/c.ts': 'export const c = 1',
  '/r/web/cases.json': '{}',
  '/r/server/a.test.ts': "import './a.ts'",
  '/r/server/b.test.ts': "import './b.ts'",
  '/r/server/c.test.ts': "import './c.ts'",
  '/r/server/cases.test.ts': "readFileSync('web/cases.json')",
  '/r/server/spawn.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/c.ts'])",
  '/r/server/fixtures/codex/plain.jsonl': '{}',
  '/r/server/fixtures/codex/fake.mjs': '//',
  '/r/server/engines/fixtures/claude/plain.ndjson': '{}',
  '/r/web/skin.css': 'body {}',
  '/r/server/codex.test.ts': "import fs from 'node:fs'; const FIX = path.join(DIR, 'fixtures', 'codex'); const FAKE = path.join(FIX, 'fake.mjs'); readFileSync(path.join(FIX, `${name}.jsonl`)); spawn(process.execPath, [FAKE])",
  '/r/server/replay.test.ts': "import fs from 'node:fs'; for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.ndjson'))) {}",
  '/r/web/theme.test.ts': "import fs from 'node:fs'; for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.css'))) {}",
}
const opts = { read: (f) => files[f], exists: (f) => f in files, root: '/r' }
const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
const pick = (...c) => affected(tests, c, opts)

test('a changed file selects the tests that import it, directly or through other files', () => {
  assert.deepEqual(pick('server/a.ts').sort(), ['/r/server/a.test.ts', '/r/server/b.test.ts'])
  assert.deepEqual(pick('server/b.ts'), ['/r/server/b.test.ts'])
})

test('a file named by path (a cases file, a script a test starts) selects that test', () => {
  assert.deepEqual(pick('web/cases.json'), ['/r/server/cases.test.ts'])
  assert.deepEqual(pick('server/c.ts').sort(), ['/r/server/c.test.ts', '/r/server/spawn.test.ts'])
})

test('fixtures a test builds the name of or scans by extension select that test', () => {
  assert.deepEqual(pick('server/fixtures/codex/plain.jsonl'), ['/r/server/codex.test.ts'])
  assert.deepEqual(pick('server/fixtures/codex/fake.mjs'), ['/r/server/codex.test.ts'])
  assert.deepEqual(pick('server/engines/fixtures/claude/plain.ndjson'), ['/r/server/replay.test.ts'])
  assert.deepEqual(pick('web/skin.css'), ['/r/web/theme.test.ts'])
})

test('a change nothing refers to selects nothing; a test file selects itself', () => {
  assert.deepEqual(pick('docs/readme.md'), [])
  assert.deepEqual(pick('server/a.test.ts'), ['/r/server/a.test.ts'])
})

test('files every test depends on select every test', () => {
  for (const f of ['package.json', 'pnpm-lock.yaml', 'server/testenv.ts', '.github/workflows/ci.yml', 'scripts/affected-tests.mjs']) assert.equal(pick(f, 'server/c.ts'), 'ALL')
})

test('server-mode pool intersects mode-dependent tests with affected tests', () => {
  const pool = modeTests(tests, { ...opts, modeFile: '/r/server/mode.ts' })
  // Only spawn.test.ts uses child_process/mode in this fixture: changing web/cases.json selects 0 server-mode tests.
  assert.deepEqual(affected(pool, ['web/cases.json'], opts), [])
  assert.deepEqual(affected(pool, ['server/c.ts'], opts), ['/r/server/spawn.test.ts'])
})
