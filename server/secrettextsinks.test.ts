// Persisted tool-call arguments (toolcalls.ts) and stderr tails added to task errors (stderrtail.ts) must hide the same
// credential formats as handover text: Slack app/refresh tokens, Dreamshift keys, GitLab/npm/Stripe/AWS tokens and PEM
// private key blocks, not only Anthropic/GitHub keys and bearer tokens.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-secret-sinks-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { argsLine, noteToolCall, toolCallsOf, clearToolCallsCache } = await import('./toolcalls.ts');
const { stderrTail } = await import('./stderrtail.ts');

const tokens = [
  'xapp-' + '1-A0123-1234567890-abcdef1234567890',
  'xoxe' + '-1-abcdef1234567890-abcdef',
  'tdk_' + 'a'.repeat(43),
  'tdv_' + 'b'.repeat(48),
  'tdwh_' + 'c'.repeat(43),
  'glpat-' + 'e'.repeat(24),
  'npm_' + 'f'.repeat(36),
  'sk_' + 'live_' + 'g'.repeat(24),
  'AKIA' + 'ABCDEFGHIJKLMNOP',
];
const key = '-----BEGIN ' + 'PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END ' + 'PRIVATE KEY-----';
const assertScrubbed = (out: string, where: string) => {
  for (const tok of tokens) assert.ok(!out.includes(tok), `${where} keeps ${tok.slice(0, 6)}`);
  assert.ok(!out.includes('MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'), `${where} keeps the private key body`);
  assert.ok(out.includes('[hidden]'), `${where} marks hidden text`);
};

test('persisted tool-call arguments hide all token formats and private keys', () => {
  for (const tok of tokens) assertScrubbed(argsLine({ note: tok }), `argsLine ${tok.slice(0, 6)}`);
  assertScrubbed(argsLine({ note: key }), 'argsLine private key');
  const taskId = 'secret-task';
  for (const tok of [...tokens, key]) noteToolCall(taskId, 'secret_call', { value: tok }, false, Date.now());
  clearToolCallsCache();
  const raw = fs.readFileSync(path.join(data, 'toolcalls', `${taskId}.jsonl`), 'utf8');
  assertScrubbed(raw, 'toolcalls file');
  assertScrubbed(JSON.stringify(toolCallsOf(taskId)), 'toolCallsOf reload');
});

test('stderr tails put into task errors hide all token formats and private keys', () => {
  const t = stderrTail(5000);
  t.add(`request failed with ${tokens.join(' ')} and ${key}`);
  assertScrubbed(t.text(), 'stderr tail');
});
