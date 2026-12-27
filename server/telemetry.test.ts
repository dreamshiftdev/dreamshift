// Every place that starts Codex or the CUA driver turns its telemetry off (env.ts: CODEX_TELEMETRY_OFF, TELEMETRY_OFF).
// A new spawn site fails here until it does the same. The connectors of the kit: kit/test/telemetry.test.mjs.
// scans: server/*.ts, electron/*.cjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const files = (dir: string, ext: string) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(ext) && !/\.test\./.test(f)).map((f) => path.join(dir, f));
const lines = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').map((text, i) => ({ f, n: i + 1, text }));

test('every Codex app-server start has its telemetry off, on the command line or in the thread config', () => {
  const starts = files('server', '.ts').flatMap(lines).filter((l) => /\[\s*'app-server'/.test(l.text) && !/^\s*\/\//.test(l.text));
  assert.ok(starts.length >= 4, 'the scan found the spawn sites');
  const bad = starts.filter((l) => !/codexTelemetryArgs\(\)|telemetry: off in the thread config/.test(l.text));
  assert.deepEqual(bad.map((l) => `${l.f}:${l.n}`), []);
});

test('the thread config of every Codex turn starts from CODEX_TELEMETRY_OFF', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server/runner.ts'), 'utf8');
  assert.match(src, /const extra(?:: Record<string, unknown>)? = \{ \.\.\.CODEX_TELEMETRY_OFF, \.\.\.config \}/);
});

test('every CUA driver call of the desktop app has its telemetry off', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron/computeragent.cjs'), 'utf8') + fs.readFileSync(path.join(ROOT, 'electron/cuadriver.cjs'), 'utf8');
  assert.match(src, /CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', DO_NOT_TRACK: '1'/);
  const runs = lines('electron/cuadriver.cjs').filter((l) => /await run\(p, \[/.test(l.text));
  assert.ok(runs.length > 0);
  assert.deepEqual(runs.filter((l) => !/TELEMETRY_OFF/.test(l.text)).map((l) => `${l.f}:${l.n}`), []);
});
