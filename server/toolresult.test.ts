// Own loop: GitHub's get_file_contents returns the file as an embedded resource, beside a short note.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from './store.ts';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-toolresult-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const connector = path.join(dir, 'connector.mjs');
fs.writeFileSync(connector, `import readline from 'node:readline';
const results = {
  initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'files', version: '1' } },
  'tools/list': { tools: [{ name: 'get_file_contents', description: 'Read a file', inputSchema: { type: 'object', properties: {} } }] },
  get_file_contents: { content: [
    { type: 'text', text: 'successfully downloaded text file (SHA: abc)' },
    { type: 'resource_link', name: 'preview.png', uri: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
    { type: 'resource', resource: { uri: 'repo://octo/demo/contents/README.md', mimeType: 'text/plain; charset=utf-8', text: 'The launch code is 4711.' } },
  ] },
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: results[m.method === 'tools/call' ? m.params.name : m.method] ?? {} }));
});
`);
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { files: { type: 'stdio', command: process.execPath, args: [connector] } } }));

let toolResults: string[] = [];
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    if (!q.url?.includes('chat/completions')) return void res.end('{}');
    const j = JSON.parse(body) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const results = j.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
    if (j.tools) toolResults = results;
    const message = j.tools && !results.length ? { tool_calls: [{ id: 'c1', function: { name: 'mcp__files__get_file_contents', arguments: '{}' } }] } : { content: 'ok' };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const { closeProxies } = await import('./mcpproxy.ts');
const p = providers.addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

after(() => {
  model.close();
  closeProxies();
});

test('own loop: the model reads a file a connector returns as an embedded resource', async () => {
  const { id } = store.createTask({ prompt: 'read it', cwd: dir, model: 'mock', provider: p.id });
  await send(id, 'read it', 'wait', 'person');
  await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  assert.equal(toolResults.length, 1);
  assert.ok(!toolResults[0]!.includes('AAAA'), 'inline preview reached the model');
  assert.match(toolResults[0]!, /The launch code is 4711\./);
  const row = store.getEvents(id).find((e): e is Extract<ChatEvent, { kind: 'tool' }> => e.kind === 'tool');
  assert.equal(row?.result, toolResults[0]);
});
