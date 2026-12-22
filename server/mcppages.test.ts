// A connector may give its tool list in pages (`nextCursor`, MCP "Pagination"). A chat gets every page as one list
// (kit/lib/toolpages.mjs in mcpproxy.ts), and a cursor is never kept for a later session.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mcppages-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = process.env.USERPROFILE = dir; // the connectors of this home (Windows reads USERPROFILE)
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const body = (q: http.IncomingMessage) =>
  new Promise<string>((r) => {
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => r(b));
  });
const listen = (s: http.Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

/** The connector: five tools, two a page. Its cursors are good until `epoch` changes, as after a restart. */
const TOOLS = ['list_deals', 'get_deal', 'create_deal', 'update_deal', 'close_deal'];
let epoch = 1;
let broken = false;
/** The cursor of the last page, for a server that never leaves it out. */
let lastCursor: string | undefined;
/** The cursor of each tools/list it got (null: the first page). */
const listed: (string | null)[] = [];
const connector = http.createServer(async (q, res) => {
  if (q.method !== 'POST') return void res.writeHead(405).end();
  const m = JSON.parse(await body(q)) as { id?: number; method: string; params: { protocolVersion: string; cursor?: string; name?: string } };
  const send = (a: object) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...a }));
  if (m.method === 'initialize') return send({ result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'crm', version: '1' } } });
  if (m.method === 'tools/call') return send({ result: { content: [{ type: 'text', text: `ran ${m.params.name}` }] } });
  if (m.method !== 'tools/list') return void res.writeHead(202).end();
  const cursor = m.params?.cursor;
  listed.push(cursor ?? null);
  const [e, at] = cursor ? cursor.split(':').map(Number) : [epoch, 0];
  if (e !== epoch || (broken && at)) return send({ error: { code: -32602, message: 'Invalid cursor' } });
  const next = at + 2 < TOOLS.length ? `${epoch}:${at + 2}` : lastCursor;
  send({ result: { tools: TOOLS.slice(at, at + 2).map((name) => ({ name, description: name, inputSchema: { type: 'object' } })), ...(next === undefined ? {} : { nextCursor: next }) } });
});
/** The tools of each request the model got. */
const offered: string[][] = [];
const model = http.createServer(async (q, res) => {
  const j = JSON.parse((await body(q)) || '{}') as { tools?: { function: { name: string } }[] };
  if (j.tools) offered.push(j.tools.map((t) => t.function.name));
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
});
const url = `${await listen(connector)}/mcp`;
const cfg = { type: 'http', url, headers: { Authorization: 'Bearer test' } };
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { crm: cfg } }));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const { closeProxies, proxyServer } = await import('./mcpproxy.ts');
const { CALLER, dropEngineServers, handleEngineMcp, registerEngineServers } = await import('./enginemcp.ts');
type SdkServer = import('./enginemcp.ts').SdkServer;
const p = providers.addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: await listen(model), models: ['mock'] });

after(() => {
  closeProxies();
  for (const s of [connector, model]) {
    s.closeAllConnections();
    s.close();
  }
});

/** The connector as one chat's engine reaches it; `cacheKey`: its own kept lists. */
const chat = (id: string, cacheKey: string) => registerEngineServers(id, { crm: proxyServer('crm', cfg as never, dir, { cacheKey }) as unknown as SdkServer });
const names = async (id: string) => ((await handleEngineMcp(id, 'crm', { id: 1, method: 'tools/list' }))!.result as { tools: { name: string }[]; nextCursor?: string });

test('a turn of the own loop offers the model every tool of a connector whose list has pages', async () => {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'mock', provider: p.id });
  void send(id, 'hello', 'wait', 'person');
  await until('the model is asked', () => offered.length > 0, 20_000);
  await until('the turn ends', () => !isRunning(id) && !store.getTask(id)!.busy, 10_000);
  assert.deepEqual(offered[0].filter((n) => n.startsWith('mcp__crm__')), TOOLS.map((n) => `mcp__crm__${n}`));
});

test('one list without a cursor, kept whole; connectors.call_tool lists every tool too', async () => {
  chat('c1', 'whole');
  listed.length = 0;
  const r = await names('c1');
  assert.deepEqual(r.tools.map((t) => t.name), TOOLS);
  assert.equal(r.nextCursor, undefined);
  assert.deepEqual(listed, [null, '1:2', '1:4']);
  // The connector restarts: its old cursors are gone. The kept list needs none.
  epoch = 2;
  chat('c2', 'whole');
  assert.deepEqual((await names('c2')).tools.map((t) => t.name), TOOLS);
  assert.equal(listed.length, 3, 'the kept list answers');
  const all = await handleEngineMcp('c2', CALLER, { id: 2, method: 'tools/call', params: { name: 'call_tool', arguments: { server: 'crm' } } });
  assert.deepEqual(JSON.parse((all!.result as { content: { text: string }[] }).content[0].text).map((t: { name: string }) => t.name), TOOLS);
  for (const c of ['c1', 'c2']) dropEngineServers(c);
});

test('a later page that fails: the pages read so far answer, and the next list asks again', async () => {
  chat('c3', 'broken');
  broken = true;
  assert.deepEqual((await names('c3')).tools.map((t) => t.name), TOOLS.slice(0, 2));
  broken = false;
  assert.deepEqual((await names('c3')).tools.map((t) => t.name), TOOLS);
  dropEngineServers('c3');
});

test('a server whose last page still names a cursor is asked once for it and adds no tool twice', async () => {
  for (const c of ['', `${epoch}:2`]) {
    lastCursor = c;
    chat('c4', `last ${c}`);
    assert.deepEqual((await names('c4')).tools.map((t) => t.name), TOOLS);
    dropEngineServers('c4');
  }
  lastCursor = undefined;
});
