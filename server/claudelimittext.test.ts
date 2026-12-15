// Claude Code names a limit in words ("You've hit your 5-hour limit · resets 1pm"), and so can an answer about another
// service ("Stripe says usage limit reached"). Only the message Claude Code marks with an error is its own limit: an
// answer shows in the chat and the account stays in use. Runs against a fake Claude Code speaking the SDK's stream-json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-climit-'));
const data = path.join(dir, 'data');
const work = path.join(dir, 'work');
for (const d of [data, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
delete process.env.TASKDESK_MODE;
// Fake Claude Code: answers the first message with the one in message.json, then ends.
const fake = path.join(dir, 'claude');
fs.writeFileSync(
  fake,
  `#!${process.execPath}
const fs = require('node:fs');
const out = (m) => process.stdout.write(JSON.stringify({ session_id: 's1', ...m }) + '\\n');
let started = false;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  if (m.type !== 'user' || started) return;
  started = true;
  const { text, error } = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, 'message.json'))}, 'utf8'));
  out({ type: 'system', subtype: 'init', mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i1' });
  out({ ...m, isReplay: true });
  out({ type: 'assistant', ...(error ? { error } : {}), message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, uuid: 'a1' });
  out({ type: 'result', subtype: 'success', is_error: !!error, result: text, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r1' });
  process.exit(0);
});
`,
  { mode: 0o755 },
);
process.env.TASKDESK_CLAUDE = fake;

const store = await import('./store.ts');
const { providerLimitedUntil, send } = await import('./runner.ts');
// The runner may still write its log while the process exits: a leftover tmp folder is fine, a crash is not.
process.on('exit', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

const turn = async (text: string, error?: string) => {
  fs.writeFileSync(path.join(dir, 'message.json'), JSON.stringify({ text, error }));
  const { id } = store.createTask({ prompt: 'p', cwd: work, model: 'opus' });
  await send(id, 'why did it fail?', 'wait');
  return { pending: store.getTask(id)!.pending, said: store.getEvents(id).some((e) => e.kind === 'assistant' && e.text === text) };
};

test('an answer that names the usage limit of another service is an answer', async () => {
  assert.deepEqual(await turn('The import failed: Stripe says usage limit reached for the test account.'), { pending: 'reply', said: true });
  assert.equal(providerLimitedUntil(null, 'claude'), null);
});

// The errors Claude Code 2.1.177 to 2.1.347 sets: rate_limit counts whatever the words are, another error only with them.
for (const [text, error] of [
  ["You're out of usage credits · resets 1pm (Europe/Berlin)", 'rate_limit'],
  ["API Error: 400 You've hit your monthly spend limit.", 'unknown'],
]) {
  test(`Claude Code's own limit stops the task: ${error}`, async () => {
    assert.deepEqual(await turn(text, error), { pending: 'limit', said: false });
  });
}
