// A computer that sleeps while an agent works (its lid closed): the agent slept too, so that time is not its silence.
// After the wake the command it waits for goes on and the turn ends as usual (turnwatch.ts sleptSince).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-turnwatchsleep-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// The watchdog checks every 750 ms; an open command keeps its default limit of 3 hours.
process.env.TASKDESK_TURN_SILENCE_MIN = '0.05';

// The model starts a command that outlasts several checks, then answers.
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    if (!q.url?.includes('chat/completions')) return void res.end('{}');
    const ran = (JSON.parse(body) as { messages: { role: string }[] }).messages.some((m) => m.role === 'tool');
    const message = ran ? { content: 'The build is done.' } : { tool_calls: [{ id: 'c1', function: { name: 'Bash', arguments: JSON.stringify({ command: 'sleep 3' }) } }] };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 1 } }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
after(() => void model.close());

const store = await import('./store.ts');
const { addProvider } = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const p = addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

test('a night with the lid closed does not end the turn of an agent at work', async () => {
  const { id } = store.createTask({ prompt: 'build it', cwd: dir, model: 'mock', provider: p.id });
  void send(id, 'build it', 'wait', 'person');
  await until('the command runs', () => store.getEvents(id).some((e) => e.kind === 'tool' && e.name === 'Bash'));
  const clock = Date.now;
  Date.now = () => clock() + 8 * 3_600_000;
  await until('the turn ends', () => !isRunning(id));
  const said = store.getEvents(id).flatMap((e) => (e.kind === 'assistant' || e.kind === 'error' || e.kind === 'status' ? [e.text] : []));
  assert.deepEqual(said, ['The build is done.']);
});
