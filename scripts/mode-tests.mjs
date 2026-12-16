#!/usr/bin/env node
// The tests whose result can depend on TASKDESK_MODE (CI's "Server mode (Linux)" job runs only these; the core job
// runs every test in the default mode). A test depends on the mode when it reaches server/mode.ts through its imports,
// names TASKDESK_MODE or mode.ts itself, or starts another process (child_process): that process reads the mode too.
// The rule follows the imports, so a new test or module needs no list.
//   mode-tests.mjs               print the mode-dependent test files
//   mode-tests.mjs --run         run the mode-dependent test files
//   mode-tests.mjs --run --all   run every test file from package.json's test globs (`pnpm test`)
import { readFileSync, existsSync, statSync, globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { dirname, resolve, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The same test files as `pnpm test`: its globs, read from package.json, so a new test folder needs no second edit.
export const testGlobs = (pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))) =>
  pkg.scripts.test.split(/\s+/).filter((t) => /\.test\.[a-z]+$/.test(t))
const MODE_FILE = join(ROOT, 'server/mode.ts')
const EXT = ['', '.ts', '.tsx', '.mjs', '.cjs', '.js']

/** Local files a source file imports or requires (relative specifiers only). */
export function importsOf(file, read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile()) {
  const out = new Set()
  for (const m of read(file).matchAll(/(?:from|import|require)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), m[1])
    const hit = EXT.map((e) => base + e).find(exists)
    if (hit) out.add(hit)
  }
  return out
}

export function modeTests(tests, { read = (f) => readFileSync(f, 'utf8'), exists, modeFile = MODE_FILE } = {}) {
  const memo = new Map()
  const reaches = (file, seen = new Set()) => {
    if (file === modeFile) return true
    if (memo.has(file)) return memo.get(file)
    if (seen.has(file)) return false
    seen.add(file)
    const hit = [...importsOf(file, read, exists)].some((f) => reaches(f, seen))
    if (seen.size === 1 || hit) memo.set(file, hit) // only a complete answer is cached (a cycle cut can hide a hit)
    return hit
  }
  return tests.filter((t) => reaches(t) || /TASKDESK_MODE|mode\.ts|child_process/.test(read(t)))
}

/** Tests that launch a real Chrome/Chromium or Xvfb display: run 2 at a time after the rest so they never starve each
 * other for CPU while non-browser tests use the whole 8-vCPU runner. */
export const isBrowserTest = (file, read = (f) => readFileSync(f, 'utf8')) =>
  /\bServerBrowser\b|\bfindChrome\s*\(\s*\)|\bspawn\s*\(\s*['"]Xvfb['"]/.test(read(file))

export function splitBrowserTests(files, { read = (f) => readFileSync(f, 'utf8'), root = ROOT } = {}) {
  const main = []
  const browser = []
  for (const f of files) {
    const abs = isAbsolute(f) ? f : join(root, f)
    let heavy = false
    try { heavy = isBrowserTest(abs, read) } catch { /* unreadable: keep in main */ }
    ;(heavy ? browser : main).push(f)
  }
  return { main, browser }
}

export function testConcurrency(cpus = availableParallelism(), env = process.env) {
  const forced = Number(env.TASKDESK_TEST_CONCURRENCY)
  if (Number.isInteger(forced) && forced >= 1) return forced
  return Math.min(7, Math.max(4, cpus - 1))
}

export function runTestFiles(files, { root = ROOT } = {}) {
  if (!files.length) return 0
  const { main, browser } = splitBrowserTests(files, { root })
  const runBatch = (batch, concurrency) => {
    if (!batch.length) return 0
    const r = spawnSync(
      process.execPath,
      ['--import', './server/testenv.ts', '--test', `--test-concurrency=${concurrency}`, '--test-timeout=120000', '--test-force-exit', ...batch],
      { cwd: root, stdio: 'inherit', env: { ...process.env, TASKDESK_KIT_SECRETS: 'file' } },
    )
    return r.status ?? 1
  }
  const mainConc = testConcurrency()
  const browserConc = Math.min(2, mainConc)
  const first = runBatch(main, mainConc)
  if (first !== 0) return first
  return runBatch(browser, browserConc)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const runAll = args.includes('--all')
  const run = args.includes('--run')
  const all = testGlobs().flatMap((g) => globSync(g, { cwd: ROOT })).map((f) => join(ROOT, f)).sort()
  const files = (runAll ? all : modeTests(all)).map((f) => f.slice(ROOT.length + 1))
  if (!run) {
    console.log(files.join('\n'))
    process.exit(0)
  }
  if (!runAll) console.error(`${files.length} of ${all.length} test files depend on the mode`)
  process.exit(runTestFiles(files))
}
