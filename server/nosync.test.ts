// Sync child processes in the service (#3391): an `execFileSync`, `spawnSync` or `execSync` stops the one event loop
// every task, app and phone shares until the command ends. server/nosync.json lists the ones that may stay (startup,
// install, shutdown, a person's action, a short read that is cached), each with a `find` for its line and the reason.
// This test reads every non-test file in server/: each call must match exactly one entry of its file, so a new call
// fails here, and an entry that matches no call fails too, so the list cannot rot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import data from './nosync.json' with { type: 'json' };

type Entry = { file: string; find: string; why: string };
const ALLOWED = (data as { allowed: Entry[] }).allowed;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYNC = ['execFileSync', 'spawnSync', 'execSync'];

/** The service's own code: no tests, no fixtures (they stand in for other programs). */
function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'fixtures' ? [] : files(p);
    return /\.[cm]?[jt]s$/.test(d.name) && !/\.test\.[cm]?[jt]s$/.test(d.name) ? [p] : [];
  });
}

/** Every line with a sync call. Imports from child_process are not calls, but an alias they give (`execFileSync as
 *  run`, `{ execSync: run } = require(…)`) is followed; `cp.execSync` is found by its name. Whole-line comments are out. */
function syncCalls(): { file: string; line: number; text: string }[] {
  const out: { file: string; line: number; text: string }[] = [];
  for (const p of files(path.join(ROOT, 'server'))) {
    const names = [...SYNC];
    const src = fs.readFileSync(p, 'utf8').replace(/^(?:import|const|let|var)\b[^;]*?(?:from\s*|require\(\s*)['"](?:node:)?child_process['"]/gm, (s) => {
      for (const m of s.matchAll(new RegExp(`\\b(?:${SYNC.join('|')})\\s*(?:\\bas\\b|:)\\s*(\\w+)`, 'g'))) names.push(m[1]);
      return s.replace(/[^\n]/g, '');
    });
    const re = new RegExp(`\\b(?:${names.join('|')})\\b`);
    const file = path.relative(ROOT, p).split(path.sep).join('/');
    src.split('\n').forEach((text, i) => {
      if (re.test(text) && !/^\s*(\/\/|\/\*|\*)/.test(text)) out.push({ file, line: i + 1, text: text.trim() });
    });
  }
  return out;
}

test('every entry names a file, the call it allows and why it may block', () => {
  const seen = new Set<string>();
  for (const e of ALLOWED) {
    const k = `${e.file} ${e.find}`;
    assert.ok(!seen.has(k), `${k} twice`);
    seen.add(k);
    assert.ok(e.why?.trim(), `${k}: why it may block the service`);
  }
});

test('every sync child process in server/ matches exactly one entry, and every entry still matches a call', () => {
  const used = new Set<Entry>();
  const wrong: string[] = [];
  for (const c of syncCalls()) {
    const hits = ALLOWED.filter((e) => e.file === c.file && new RegExp(e.find).test(c.text));
    for (const e of hits) used.add(e);
    if (hits.length === 0) wrong.push(`${c.file}:${c.line}: a sync child process blocks the service; use runCapped (capout.ts) or execFile, or add it to server/nosync.json with why: ${c.text.slice(0, 100)}`);
    if (hits.length > 1) wrong.push(`${c.file}:${c.line}: matches ${hits.length} entries of server/nosync.json, make their finds narrower`);
  }
  for (const e of ALLOWED) if (!used.has(e)) wrong.push(`${e.file} ${e.find}: no sync call matches any more, remove it from server/nosync.json`);
  assert.deepEqual(wrong, []);
});
