// A scheduled fresh run that ends with a card or a done report is a successful run: its job's failure streak and its
// last result must be updated, not left at an earlier failure. Own loop against a small fake OpenAI-compatible server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-scheduledcard-'));
const data = path.join(dir, 'data');
const work = path.join(dir, 'work');
fs.mkdirSync(data);
fs.mkdirSync(work);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CARE_REPAIR = 'off';
process.env.TASKDESK_RETRO = 'off';

let id = 0;
function sse(res: http.ServerResponse, chunks: { delta: Record<string, unknown>; finish?: string }[]) {
  const gen = `gen-${++id}`;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'close' });
  for (const c of chunks) res.write(`data: ${JSON.stringify({ id: gen, model: 'mock', choices: [{ delta: c.delta, finish_reason: c.finish ?? null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ id: gen, model: 'mock', choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}
const text = (t: string) => ({ delta: { content: t }, finish: 'stop' });
const tool = (name: string, args: unknown) => ({ delta: { tool_calls: [{ index: 0, id: `call-${id}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish: 'tool_calls' });

const model = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'GET' && (url.pathname === '/api/version' || url.pathname === '/v1/api/version')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"version":"0"}');
    return;
  }
  if (req.method === 'GET' && (url.pathname === '/api/tags' || url.pathname === '/v1/api/tags')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"models":[{"name":"mock"}]}');
    return;
  }
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    let request: { messages?: { role?: string; content?: unknown }[] } = {};
    try { request = JSON.parse(body); } catch {}
    const messages = request.messages ?? [];
    const all = messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n');
    const last = messages.at(-1);
    const result = last?.role === 'tool';
    const user = [...messages].reverse().find((m) => m.role === 'user');
    const ask = typeof user?.content === 'string' ? user.content : JSON.stringify(user?.content ?? '');
    if (/Decide\. Reply with the JSON object only/.test(all)) return sse(res, [text('{"action":"escalate","reason":"done"}')]);
    if (!result && ask.includes('CARD_RUN')) return sse(res, [tool('mcp__taskdesk__ask_user', { question: 'Which region?', options: [{ label: 'EU' }, { label: 'US' }] })]);
    if (!result && ask.includes('DONE_RUN')) return sse(res, [tool('mcp__taskdesk__report_done', { summary: 'Checked the alerts and found nothing to fix.' })]);
    return sse(res, [text('Done.')]);
  });
});
await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
const port = (model.address() as { port: number }).port;

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { runJobNow } = await import('./runner.ts');
const provider = providers.addProvider({ kind: 'ollama', name: 'Mock', baseUrl: `http://127.0.0.1:${port}`, models: ['mock'] });
assert.equal(providers.engineOf(providers.getProvider(provider.id)), 'loop');

function newJobTask(prompt: string) {
  const t = store.createTask({ prompt: 'p', cwd: work, model: 'mock', provider: provider.id });
  store.updateTask(t.id, {
    status: 'input',
    pending: null,
    workflow: { jobs: [{ id: 'job', cron: '0 9 * * *', prompt, nextRunAt: Date.now() + 3_600_000, fresh: true, failures: 2, last: { at: 1, end: 'failed', text: 'no access' } }] },
  });
  return t;
}

async function run(t: { id: string }, check: () => boolean) {
  assert.equal(runJobNow(t.id, 'job'), null);
  await until('the scheduled run ended', () => !store.getTask(t.id)?.busy && check(), 15_000);
  await until('freshRun cleared', () => !store.getTask(t.id)?.freshRun, 5000);
}

test('a scheduled run that asks a card clears the failure streak and records the report', async () => {
  const t = newJobTask('CARD_RUN');
  await run(t, () => store.getEvents(t.id).some((e) => e.kind === 'ask' && e.question === 'Which region?'));
  const job = store.getTask(t.id)!.workflow!.jobs[0];
  assert.equal(store.getTask(t.id)!.pending, 'ask');
  assert.equal(job.failures, 0);
  assert.equal(job.last?.end, 'report');
  assert.match(job.last?.text ?? '', /Asked you on a card|Done/);
});

test('a scheduled run that reports done clears the failure streak and records its summary', async () => {
  const t = newJobTask('DONE_RUN');
  await run(t, () => store.getEvents(t.id).some((e) => e.kind === 'done'));
  const job = store.getTask(t.id)!.workflow!.jobs[0];
  assert.equal(job.failures, 0);
  assert.equal(job.last?.end, 'report');
  assert.equal(job.last?.text, 'Checked the alerts and found nothing to fix.');
});

test.after(async () => {
  store.flushTasks();
  model.closeAllConnections?.();
  await new Promise<void>((resolve) => model.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});
