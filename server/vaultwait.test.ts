// "Asks you" (vaultmcp.ts, tools.ts): a decision on the phone while a tool call waits for it comes back as that call's
// result, and only then. The message to the agent ("… approved … Call its tools again now.", "… denied …") is for a
// decision nobody waits for any more; sent while the call waits, it tells the agent to run a call again that already ran.
// No Claude Code runs: a message to the agent shows as a chat row of Dreamshift's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const seen: { url: string; method?: string; tool?: string }[] = [];
const gw = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    seen.push({ url: req.url ?? '', method: body.method, tool: body.params?.name });
    const result = body.method === 'tools/list' ? { tools: [{ name: 'list_issues', annotations: { readOnlyHint: true } }, { name: 'create_issue', annotations: {} }] } : { content: [{ type: 'text', text: `ran ${body.params?.name}` }] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
  });
});
await new Promise<void>((r) => gw.listen(0, '127.0.0.1', r));
const port = (gw.address() as { port: number }).port;
after(() => gw.close());

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vaultwait-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_HOME = path.join(dir, '.config', 'taskdesk');
process.env.TASKDESK_KIT_SECRETS = 'file';
const cidKit = path.join(dir, 'cid-kit');
fs.mkdirSync(cidKit, { recursive: true });
const writeCidSlack = (level: 'approval' | 'never') => fs.writeFileSync(path.join(cidKit, 'connectors.json'), JSON.stringify({ connectors: { slack: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, level } } }));
writeCidSlack('approval');
fs.writeFileSync(path.join(cidKit, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: 'cid-gateway-token' } }));
const gwModule = '../kit/lib/gateway.mjs';
const kitGw = (await import(gwModule)) as { serve: (opts: { hosts: string[]; port: number; single: { name: string; dir: string }; log: () => void }) => { servers: http.Server[]; close: () => Promise<void> } };
const realGw = kitGw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'cid', dir: cidKit }, log: () => {} });
await new Promise<void>((r) => (realGw.servers[0].listening ? r() : realGw.servers[0].once('listening', r)));
const realGwPort = (realGw.servers[0].address() as { port: number }).port;
after(() => realGw.close());
const mkPerson = (id: string, name: string, gwPort = port) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: gwPort }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [mkPerson('ann', 'Ann'), mkPerson('bob', 'Bob'), mkPerson('cid', 'Cid', realGwPort)] }));

const v = await import('./vault.ts');
const { until } = await import('./testuntil.ts');
const store = await import('./store.ts');
// Its listeners send the agent the decisions nobody waits for.
const { dreamshiftTools } = await import('./tools.ts');
const { handleVaultMcp, askAhead, _gatewayKey } = await import('./vaultmcp.ts');
_gatewayKey('ann', 'Bearer ann-gateway');
_gatewayKey('bob', 'Bearer bob-gateway');
_gatewayKey('cid', 'Bearer cid-gateway-token');
v._reset();
v.setKitAsk('ann', 'linear', true);

const task = () => store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'ann' });
const told = (taskId: string) => store.getEvents(taskId).flatMap((e) => (e.kind === 'user' && e.by === 'system' ? [e.text] : []));
const pending = (taskId: string, person = 'ann') => until('the request', () => v.grantsOf(person).find((g) => g.taskId === taskId && g.state === 'pending'), 5000);
const call = (taskId: string, tool: string, name = 'linear') => handleVaultMcp(taskId, name, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: {} } }) as Promise<{ result?: { isError?: boolean; content: { text: string }[] }; error?: { message: string } }>;

test('a decision while the tool call waits is only its result: no message to call it again', async () => {
  const a = task();
  const ran = call(a.id, 'create_issue');
  v.approve('ann', (await pending(a.id)).id, undefined, undefined);
  assert.equal((await ran).result?.content[0].text, 'ran create_issue');
  // Asked ahead and approved after: nobody waits, so the agent hears it (and by then the call above had its turn).
  const later = task();
  v.approve('ann', askAhead(later.id, 'linear', 'Create the release issue', { write: true }).grant.id, undefined, undefined);
  await until('the message for the request nobody waits for', () => told(later.id).some((t) => t.includes('Call its tools again now')), 5000);
  assert.deepEqual(told(a.id), []);
});

test('a level change closes an open request: the waiting call goes by the new level, a chat that no longer waits is told', async () => {
  v.setKitAsk('ann', 'linear', true);
  const waits = task();
  const ran = call(waits.id, 'create_issue');
  await pending(waits.id);
  const later = task();
  askAhead(later.id, 'linear', 'Create the release issue', { write: true });
  v.setKitAsk('ann', 'linear', false);
  assert.equal((await ran).result?.content[0].text, 'ran create_issue');
  // A follow-up call later in the same turn goes by the new level too.
  assert.equal((await call(waits.id, 'create_issue')).result?.content[0].text, 'ran create_issue');
  await until('the message for the request nobody waits for', () => told(later.id).some((t) => t.includes('changed the level of linear')), 5000);
  assert.deepEqual(told(waits.id), []);
});

test('a Bot waiting for a teammate connector never runs on a level change', async () => {
  v.setKitAsk('bob', 'linear', true);
  const bot = { name: 'Docs', face: '🤖', job: 'j', budget: 0, level: 1 as const, dir, since: 0 };
  const t = task();
  store.updateTask(t.id, { bot: { ...bot, team: ['bob'] } });
  const before = seen.filter((s) => s.url.includes('/u/bob/') && s.method === 'tools/call').length;
  const ran = call(t.id, 'create_issue', 'linear_bob');
  await pending(t.id, 'bob');
  v.setKitAsk('bob', 'linear', false);
  const r = await ran;
  assert.equal(r.result?.isError, true);
  assert.match(r.result!.content[0].text, /level.*changed.*no longer use/i);
  assert.equal(seen.filter((s) => s.url.includes('/u/bob/') && s.method === 'tools/call').length, before);
});

test('protected_access that still waits says the level changed', async () => {
  v.setKitAsk('ann', 'linear', true);
  const t = task();
  const pa = dreamshiftTools(t.id, () => ({ ask: null, done: null })).find((x) => x.name === 'protected_access')!;
  const waited = pa.handler({ connector: 'linear', reason: 'Create the release issue', write: true });
  await pending(t.id);
  v.setKitAsk('ann', 'linear', false);
  const r = await waited;
  assert.match(r.content[0].text, /changed the level of linear/);
  assert.doesNotMatch(r.content[0].text, /Waiting for/);
  assert.deepEqual(told(t.id), []);
});

test('a phone-held account set to Never for agents tells a waiting call and an idle chat', async () => {
  const acc = v._addAccount('ann', 'google', 'ann@example.com');
  const waits = task();
  const ran = call(waits.id, 'list_issues', acc.connector!);
  await pending(waits.id);
  const later = task();
  askAhead(later.id, acc.connector!, 'Read mail', {});
  v.setAccountLevel('ann', acc.connector!, 'never');
  const r = await ran;
  assert.equal(r.result?.isError, true);
  assert.match(r.result!.content[0].text, /turned off for agents/);
  const again = await call(waits.id, 'list_issues', acc.connector!);
  assert.equal(again.result?.isError, true);
  assert.match(again.result!.content[0].text, /turned off for agents/);
  await until('the message for the phone-held request nobody waits for', () => told(later.id).some((t) => t.includes(`changed the level of ${acc.connector}`)), 5000);
  assert.deepEqual(told(waits.id), []);
});

test('a level change to Never for agents while a tool call waits returns the gateway text with the call id and no extra message', async () => {
  writeCidSlack('approval');
  v.setKitAsk('cid', 'slack', true);
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'cid' });
  const ran = handleVaultMcp(t.id, 'slack', { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'create_issue', arguments: {} } }) as Promise<{ id?: unknown; error?: { message: string } }>;
  await pending(t.id, 'cid');
  writeCidSlack('never');
  v.setKitAsk('cid', 'slack', false);
  const r = await ran;
  assert.equal(r.id, 7);
  assert.match(r.error!.message, /turned off for agents/);
  const again = (await handleVaultMcp(t.id, 'slack', { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'create_issue', arguments: {} } })) as { id?: unknown; error?: { message: string } };
  assert.equal(again.id, 8);
  assert.match(again.error!.message, /turned off for agents/);
  assert.deepEqual(told(t.id), []);
});
