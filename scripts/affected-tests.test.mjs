import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { affected } from './affected-tests.mjs'
import { modeTests, runtimeImportsOf } from './mode-tests.mjs'

// Paths are made with node:path, so the cases run the same on every OS (CI is Linux; people run the selector on
// Windows and macOS too).
const ROOT = path.resolve('/r')
const at = (p) => path.resolve(ROOT, p)
const raw = {
  'server/mode.ts': 'export const MODE = 1',
  'server/a.ts': 'export const a = 1',
  'server/b.ts': "import { a } from './a.ts'",
  'server/c.ts': 'export const c = 1',
  'server/entry.ts': "import { MODE } from './mode.ts'; import { c } from './c.ts'; export const e = MODE + c",
  'web/cases.json': '{}',
  'server/a.test.ts': "import './a.ts'",
  'server/b.test.ts': "import './b.ts'",
  'server/c.test.ts': "import './c.ts'",
  'server/cases.test.ts': "readFileSync('web/cases.json')",
  'server/spawn.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/c.ts'])",
  'server/spawn-entry.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/entry.ts'])",
}
const files = Object.fromEntries(Object.entries(raw).map(([f, text]) => [at(f), text]))
const opts = { read: (f) => files[f], exists: (f) => f in files, root: ROOT }
const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
const pick = (...c) => affected(tests, c, opts)
/** The selected tests as repo-relative names with "/", the way a person reads them. */
const names = (sel) => (sel === 'ALL' ? 'ALL' : sel.map((f) => path.relative(ROOT, f).split(path.sep).join('/')).sort())

test('a changed file selects the tests that import it, directly or through other files', () => {
  assert.deepEqual(names(pick('server/a.ts')), ['server/a.test.ts', 'server/b.test.ts'])
  assert.deepEqual(names(pick('server/b.ts')), ['server/b.test.ts'])
})

test('a file named by path (a cases file, a script a test starts) selects that test', () => {
  assert.deepEqual(names(pick('web/cases.json')), ['server/cases.test.ts'])
  assert.deepEqual(names(pick('server/c.ts')), ['server/c.test.ts', 'server/spawn-entry.test.ts', 'server/spawn.test.ts'])
})

test('a change nothing refers to selects nothing; a test file selects itself', () => {
  assert.deepEqual(names(pick('docs/readme.md')), [])
  assert.deepEqual(names(pick('server/a.test.ts')), ['server/a.test.ts'])
})

test('a test that walks folders says what it reads in a `// scans:` line, its own or the walking script\'s: a change of such a file selects it', () => {
  const walkers = {
    'scripts/walk.mjs': '// The pages and the phone apps.\n// scans: web/*.tsx ios/**\nexport const walk = 1',
    'web/pages.test.ts': "import '../scripts/walk.mjs'",
    'scripts/sleeps.test.mjs': '// scans: **/*.test.ts\nreaddirSync(dir)',
    'web/other.test.ts': 'export {}',
    'web/Page.tsx': '',
    'web/ui/Part.tsx': '',
    'web/notes.md': '',
    'ios/App/View.swift': '',
  }
  const own = Object.fromEntries(Object.entries(walkers).map(([f, text]) => [at(f), text]))
  const sel = (...c) => names(affected(Object.keys(own).filter((f) => /\.test\.[a-z]+$/.test(f)), c, { read: (f) => own[f], exists: (f) => f in own, root: ROOT }))
  // Through the script that walks; "**" crosses folders, "*" stays in one, and only the named kind of file counts.
  assert.deepEqual(sel('web/Page.tsx'), ['web/pages.test.ts'])
  assert.deepEqual(sel('ios/App/View.swift'), ['web/pages.test.ts'])
  assert.deepEqual(sel('web/ui/Part.tsx'), [])
  assert.deepEqual(sel('web/notes.md'), [])
  // The test's own line: a changed test file selects itself and the guard over every test file.
  assert.deepEqual(sel('web/other.test.ts'), ['scripts/sleeps.test.mjs', 'web/other.test.ts'])
})

test('a module loaded through createRequire(import.meta.url)(…) is an import too: its change selects the tests of the file that loads it', () => {
  const loaded = {
    'server/load.ts': "import { createRequire } from 'node:module'\nconst tool = createRequire(import.meta.url)('../desk/tool.cjs') as { list(): string[] }\nexport const list = () => tool.list()",
    'server/load.test.ts': "import './load.ts'",
    'server/other.test.ts': 'export {}',
    'desk/tool.cjs': 'module.exports = { list: () => [] }',
  }
  const own = Object.fromEntries(Object.entries(loaded).map(([f, text]) => [at(f), text]))
  const o = { read: (f) => own[f], exists: (f) => f in own, root: ROOT }
  assert.deepEqual(names(affected(Object.keys(own).filter((f) => f.endsWith('.test.ts')), ['desk/tool.cjs'], o)), ['server/load.test.ts'])
  // The server-mode pool follows runtime imports with a reader of its own: the same module there.
  assert.deepEqual(names([...runtimeImportsOf(at('server/load.ts'), o.read, o.exists)]), ['desk/tool.cjs'])
})

test('files every test depends on select every test', () => {
  for (const f of ['package.json', 'pnpm-lock.yaml', 'server/testenv.ts', '.github/workflows/ci.yml', 'scripts/affected-tests.mjs']) assert.equal(pick(f, 'server/c.ts'), 'ALL')
})

test('server-mode pool intersects mode-dependent tests with affected tests', () => {
  const pool = modeTests(tests, { ...opts, modeFile: at('server/mode.ts') })
  // Only spawn-entry.test.ts spawns a file reaching server/mode.ts; spawn.test.ts (pure server/c.ts) is excluded.
  assert.deepEqual(names(pool), ['server/spawn-entry.test.ts'])
  assert.deepEqual(names(affected(pool, ['web/cases.json'], opts)), [])
  assert.deepEqual(names(affected(pool, ['server/c.ts'], opts)), ['server/spawn-entry.test.ts'])
})
