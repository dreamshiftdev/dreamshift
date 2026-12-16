// Clean SSE EOF is not completion without a terminal marker (#3855).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { complete, runLoop } from './agentloop.ts';

const options = { baseUrl: 'http://127.0.0.1:1/v1', model: 'fake/model' };
const messages = [{ role: 'user' as const, content: 'hi' }];
const sse = (...parts: unknown[]) => new Response(parts.map((p) => `data: ${typeof p === 'string' ? p : JSON.stringify(p)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const text = (content: string, finish?: string) => ({ choices: [{ delta: { content }, finish_reason: finish }] });
const tool = (value: string, finish?: string) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'record', arguments: JSON.stringify({ value }) } }] }, finish_reason: finish }] });

// Drive the existing retry backoff without waiting real seconds.
async function retries<T>(t: TestContext, run: () => Promise<T>): Promise<T> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = run();
  let done = false;
  p.finally(() => (done = true)).catch(() => {});
  while (!done) {
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(1000);
  }
  return p;
}

function session(t: TestContext) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loop-stream-'));
  const sessionFile = path.join(cwd, 'session.json');
  t.after(() => {
    fs.rmSync(sessionFile, { force: true });
    fs.rmdirSync(cwd);
  });
  return { cwd, sessionFile };
}

test('a clean premature EOF retries and discards the partial text and usage', async (t) => {
  let calls = 0;
  const ans = await retries(t, () => complete({
    ...options,
    fetch: async () => ++calls === 1
      ? sse(text('Partial'), { usage: { prompt_tokens: 99, completion_tokens: 4 } })
      : sse(text('Complete', 'stop'), '[DONE]'),
  }, messages, []));
  assert.equal(calls, 2);
  assert.equal(ans.content, 'Complete');
  assert.equal(ans.finish, 'stop');
  assert.equal(ans.usage, null);
});

test('an incomplete tool response never executes or enters the saved session, even after retries are exhausted', async (t) => {
  const files = session(t);
  let calls = 0;
  let executed = 0;
  let guards = 0;
  await assert.rejects(retries(t, () => runLoop({
    ...options, ...files, system: 'Test', builtins: false, maxSteps: 1,
    fetch: async () => { calls++; return sse(tool('partial')); },
    tools: [{ name: 'record', description: 'Record', parameters: { type: 'object' }, call: async () => { executed++; return { text: 'recorded' }; } }],
    guard: async () => { guards++; return null; },
  }, 'Run the test tool.', 'loop-stream-failure')), /stream ended before completion/i);
  assert.equal(calls, 3);
  assert.equal(guards, 0);
  assert.equal(executed, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(files.sessionFile, 'utf8')).messages, [{ role: 'user', content: 'Run the test tool.' }]);
});

test('a completed retry executes only its own tool call and saves only its result', async (t) => {
  const files = session(t);
  let calls = 0;
  const recorded: unknown[] = [];
  const result = await retries(t, () => runLoop({
    ...options, ...files, system: 'Test', builtins: false,
    fetch: async () => {
      calls++;
      if (calls === 1) return sse(tool('partial'));
      if (calls === 2) return sse(tool('complete', 'tool_calls'));
      return sse(text('Done'), '[DONE]');
    },
    tools: [{ name: 'record', description: 'Record', parameters: { type: 'object' }, call: async (args) => { recorded.push(args.value); return { text: 'recorded' }; } }],
  }, 'Run the test tool.', 'loop-stream-retry'));
  assert.equal(calls, 3);
  assert.equal(result.lastText, 'Done');
  assert.deepEqual(recorded, ['complete']);
  const saved = JSON.parse(fs.readFileSync(files.sessionFile, 'utf8')).messages;
  assert.equal(saved.filter((m: { role: string }) => m.role === 'tool').length, 1);
  assert.equal(JSON.parse(saved[1].tool_calls[0].function.arguments).value, 'complete');
});

test('either completion marker is sufficient; plain JSON responses are unchanged', async () => {
  for (const response of [
    () => sse(text('Finish', 'stop')),
    () => sse(text('Finish'), '[DONE]'),
    () => new Response(JSON.stringify({ choices: [{ message: { content: 'Finish' } }] }), { headers: { 'content-type': 'application/json' } }),
  ]) {
    let calls = 0;
    const ans = await complete({ ...options, fetch: async () => { calls++; return response(); } }, messages, []);
    assert.equal(ans.content, 'Finish');
    assert.equal(calls, 1);
  }
});
