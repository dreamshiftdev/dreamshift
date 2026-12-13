// A restart while a turn on Taskdesk's own loop waited for the model's window (loopWindow), before the session file
// was written: the model never got the person's message, so after the start it gets that message, not "continue"
// without it. A turn whose message the model already had goes on with the restart note as before.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-looprestart-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_ACCOUNT_USAGE = 'off';

// A fake Ollama: /api/show for the window; chat completions answer "ok", the agent's turns are recorded.
const turns: { role: string; content: string }[][] = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url?.startsWith('/api/show')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    const j = JSON.parse(body) as { messages: { role: string; content: string }[]; tools?: unknown[] };
    // Only the agent's turns (they carry the tools), not side calls such as the title or the orchestrator.
    if (j.tools?.length) turns.push(j.messages.filter((m) => m.role !== 'system'));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ id: 'x', choices: [{ delta: { content: 'ok' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: 'x', choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const store = await import('./store.ts');
const { addProvider } = await import('./providers.ts');
const { recover, unsentLoopMessage } = await import('./runner.ts');
const provider = addProvider({ kind: 'ollama', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, models: ['m'] }, null);

/** A task a restart cut off in its first turn on the loop: its session named, the session file there or not yet. */
function cutTask(prompt: string, sessionFileWritten: boolean) {
  const t = store.createTask({ prompt, cwd: dir, model: 'm', provider: provider.id });
  store.addEvent(t.id, { kind: 'user', by: 'person', mode: 'continue', text: prompt });
  const sessionId = `loop-${t.id}`;
  if (sessionFileWritten) {
    fs.mkdirSync(path.join(data, 'loop'), { recursive: true });
    fs.writeFileSync(path.join(data, 'loop', `${sessionId}.json`), JSON.stringify({ id: sessionId, messages: [{ role: 'user', content: prompt }], updatedAt: Date.now() }));
  }
  store.updateTask(t.id, { status: 'working', busy: true, sessionId, sessionProvider: provider.id });
  return t;
}

test('after a restart, a loop turn that never sent the person\'s message sends it; one that did goes on with the note', async () => {
  const before = cutTask('Count the files in this folder', false);
  const during = cutTask('List the folder', true);
  assert.equal(unsentLoopMessage(store.getTask(before.id)!)?.text, 'Count the files in this folder');
  assert.equal(unsentLoopMessage(store.getTask(during.id)!), null);

  recover();
  await until('both cut tasks had a turn', () => turns.length >= 2);
  const second = turns.find((m) => m.some((x) => String(x.content).includes('List the folder')))!;
  const first = turns.find((m) => m !== second)!;

  // The message reaches the model, once, without the restart note; the chat keeps its one row.
  assert.deepEqual(first.map((m) => String(m.content).slice(0, 40)), ['Count the files in this folder']);
  assert.equal(store.getEvents(before.id).filter((e) => e.kind === 'user').length, 1);

  // The model had the message: it goes on with the note, as before.
  assert.deepEqual(second.map((m) => m.role), ['user', 'user']);
  assert.match(second[1].content, /The Taskdesk service restarted while you were working/);
});
