// The sign-in log: rows per day and per person, the summary, and that no token ever reaches the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-authevents-'));
const { recordAuthEvent, readAuthEvents, summarizeAuthEvents, redactAuthText } = await import('./authevents.ts');

test('recordAuthEvent + readAuthEvents: by time and by person, summary per provider', () => {
  const t0 = Date.parse('2026-12-10T10:00:00Z');
  recordAuthEvent({ at: t0, provider: 'codex', account: 'codex-2', person: 'tim', kind: 'signed_out', task: 'a', concurrent: 2 });
  recordAuthEvent({ at: t0 + 60e3, provider: 'antigravity', account: 'antigravity', person: 'tim', kind: 'signed_out' });
  recordAuthEvent({ at: t0 + 864e5, provider: 'claude', account: 'acc1', person: null, kind: 'renewed', detail: { force: false } });
  assert.equal(readAuthEvents(t0 - 1, t0 + 2 * 864e5, null).length, 3);
  assert.equal(readAuthEvents(t0 - 1, t0 + 2 * 864e5, 'tim').length, 2);
  assert.equal(readAuthEvents(t0 + 864e5 - 1, t0 + 2 * 864e5, null).length, 1, 'since cuts the older day');
  assert.deepEqual(summarizeAuthEvents(readAuthEvents(t0 - 1, t0 + 2 * 864e5, null)), {
    codex: { signed_out: 1 },
    antigravity: { signed_out: 1 },
    claude: { renewed: 1 },
  });
});

test('redactAuthText: tokens, JWTs, Google tokens and long opaque strings never pass', () => {
  const jwt = `eyJhbGciOiJSUzI1NiJ9.${'a'.repeat(40)}.${'b'.repeat(30)}`;
  const cases = [
    `Claude refused (401): sk-ant-oat01-${'x'.repeat(60)}`,
    `bad token ${jwt} here`,
    `refresh_token=1//0g${'y'.repeat(50)}`,
    `{"access_token":"ya29.${'z'.repeat(80)}"}`,
    `opaque ${'Q'.repeat(64)} end`,
  ];
  for (const c of cases) {
    const out = redactAuthText(c);
    assert.ok(!/x{20}|a{20}|y{20}|z{20}|Q{20}/.test(out), `leaked: ${out}`);
  }
  assert.equal(redactAuthText('Not logged in'), 'Not logged in');
  assert.ok(redactAuthText('e'.repeat(1000)).length <= 300);
});

test('recordAuthEvent: reason and string details are redacted in the file', () => {
  const at = Date.parse('2026-12-11T10:00:00Z');
  recordAuthEvent({ at, provider: 'claude', account: 'acc2', person: 'bob', kind: 'renew_failed', reason: `refused sk-ant-ort01-${'s'.repeat(50)}`, detail: { note: `code=${'c'.repeat(40)}`, status: 400 } });
  const file = fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'auth', '2026-12-11.jsonl'), 'utf8');
  assert.ok(!file.includes('s'.repeat(20)) && !file.includes('c'.repeat(20)), file);
  const [row] = readAuthEvents(at - 1, at + 1, 'bob');
  assert.equal(row.detail?.status, 400);
});
