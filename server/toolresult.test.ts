// What an MCP tool's result says to the model and in the chat. A connector may answer with an embedded resource or a
// resource link beside its text: GitHub's get_file_contents returns the file itself that way, and the agent read only
// "successfully downloaded text file".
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
process.env.TASKDESK_LOOP_CONTEXT = '128000'; // Keep the tool result in the next request even if the preview slips through.
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

// GitHub's text file result, with an inline preview large enough to crowd the file out of the chat row, and LikeC4's
// list-projects, which answers only in structuredContent.
const connector = path.join(dir, 'connector.mjs');
fs.writeFileSync(connector, `import readline from 'node:readline';
const results = {
  initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'files', version: '1' } },
  'tools/list': { tools: [{ name: 'get_file_contents', description: 'Read a file', inputSchema: { type: 'object', properties: {} } }, { name: 'list-projects', description: 'List projects', inputSchema: { type: 'object', properties: {} } }] },
  get_file_contents: { content: [
    { type: 'text', text: 'successfully downloaded text file (SHA: abc)' },
    { type: 'resource_link', name: 'preview.png', uri: 'data:image/png;base64,' + 'A'.repeat(40_000), mimeType: 'image/png' },
    { type: 'resource', resource: { uri: 'repo://octo/demo/contents/README.md', mimeType: 'text/plain; charset=utf-8', text: 'The launch code is 4711.' } },
  ] },
  'list-projects': { content: [], structuredContent: { projects: [{ id: 'shop', title: 'Web Shop' }] } },
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: results[m.method === 'tools/call' ? m.params.name : m.method] ?? {} }));
});
`);
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { files: { type: 'stdio', command: process.execPath, args: [connector] } } }));

/** The tool results in the last request, as the model read them. */
let toolResults: string[] = [];
/** The connector's tool the model calls. */
let tool = 'get_file_contents';
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    if (!q.url?.includes('chat/completions')) return void res.end('{}');
    const j = JSON.parse(body) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const results = j.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
    if (j.tools) toolResults = results;
    const message = j.tools && !results.length ? { tool_calls: [{ id: 'c1', function: { name: `mcp__files__${tool}`, arguments: '{}' } }] } : { content: 'ok' };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const { mcpResultText, toolResultText } = await import('./toolresult.ts');
const { closeProxies } = await import('./mcpproxy.ts');
const p = providers.addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

after(() => {
  model.close();
  closeProxies();
});

/** One turn in which the model calls the connector's tool `name`. */
async function turn(name: string) {
  tool = name;
  const { id } = store.createTask({ prompt: 'read it', cwd: dir, model: 'mock', provider: p.id });
  await send(id, 'read it', 'wait', 'person');
  await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  return id;
}

test('own loop: the model reads a file a connector returns as an embedded resource', async () => {
  const id = await turn('get_file_contents');
  assert.equal(toolResults.length, 1);
  assert.ok(!toolResults[0]!.includes('AAAA'), 'inline preview reached the model');
  assert.match(toolResults[0]!, /successfully downloaded text file/);
  assert.match(toolResults[0]!, /The launch code is 4711\./);
  const row = store.getEvents(id).find((e): e is Extract<ChatEvent, { kind: 'tool' }> => e.kind === 'tool');
  assert.equal(row?.result, toolResults[0]);
});

test('own loop: the model reads a result a connector returns only as structured content', async () => {
  await turn('list-projects');
  assert.deepEqual(toolResults, ['{"projects":[{"id":"shop","title":"Web Shop"}]}']);
});

test('structured content is read only when the content has no text', () => {
  const structuredContent = { projects: ['shop'] };
  assert.equal(mcpResultText({ content: [], structuredContent }), '{"projects":["shop"]}');
  assert.equal(mcpResultText({ structuredContent }), '{"projects":["shop"]}');
  assert.equal(mcpResultText({ content: [{ type: 'text', text: ' \n' }], structuredContent }), '{"projects":["shop"]}');
  assert.equal(mcpResultText({ content: [{ type: 'text', text: 'one project: shop' }], structuredContent }), 'one project: shop');
});

test('a result without text and structured content is empty', () => {
  assert.equal(mcpResultText({ content: [] }), '');
  assert.equal(mcpResultText({ content: [], structuredContent: null }), '');
  assert.equal(mcpResultText(undefined), '');
});

test('text, images and unknown blocks read as before', () => {
  assert.equal(toolResultText('plain'), 'plain');
  assert.equal(toolResultText([{ type: 'text', text: 'a' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'text', text: 'b' }]), 'a\n[image]\nb');
  assert.equal(toolResultText([{ type: 'later' }, null]), '\n');
  assert.equal(toolResultText(undefined), '');
});

test('audio is named, its data never passed on', () => {
  assert.equal(toolResultText([{ type: 'audio', data: 'AAAA', mimeType: 'audio/wav' }]), '[audio]');
});

test('a resource link gives its name, address and type', () => {
  const link = { type: 'resource_link', name: 'big.csv', uri: 'https://example.com/big.csv', mimeType: 'text/csv' };
  assert.equal(toolResultText([{ type: 'text', text: 'too large' }, link]), 'too large\n[resource link big.csv: https://example.com/big.csv, text/csv]');
});

test('a binary resource is named, its data never passed on', () => {
  const resource = { uri: 'repo://octo/demo/contents/logo.png', mimeType: 'image/png', blob: 'iVBORw0KGgo=' };
  assert.equal(toolResultText([{ type: 'resource', resource }]), '[binary resource repo://octo/demo/contents/logo.png, image/png]');
});

test('an inline data: address is named, its payload never passed on', () => {
  const uri = ' DaTa:image/png;base64,AAAA';
  assert.equal(toolResultText([{ type: 'resource', resource: { uri, mimeType: 'image/png', blob: 'AAAA' } }]), '[binary resource inline data, image/png]');
  assert.equal(toolResultText([{ type: 'resource', resource: { uri: 'data:,inline%20copy', text: 'file body' } }]), '[resource inline data]\nfile body');
  assert.equal(toolResultText([{ type: 'resource_link', uri, name: 'preview.png', mimeType: 'image/png' }]), '[resource link preview.png: inline data, image/png]');
  assert.equal(toolResultText([{ type: 'resource_link', uri, name: uri }]), '[resource link inline data: inline data]');
});

test('an empty file is not called binary, with or without its empty text', () => {
  const resource = { uri: 'repo://octo/demo/contents/.keep', mimeType: 'text/plain' };
  assert.equal(toolResultText([{ type: 'resource', resource: { ...resource, text: '' } }]), '[resource repo://octo/demo/contents/.keep]\n');
  assert.equal(toolResultText([{ type: 'resource', resource }]), '[resource repo://octo/demo/contents/.keep, text/plain]');
});
