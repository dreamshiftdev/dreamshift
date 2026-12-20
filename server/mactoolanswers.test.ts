// Dreamshift's tools in a chat on the person's computer, after a background job (#3455): the job's end wakes the agent
// for another turn, whose tool answers go in through the session's input, so that must still be open. The path is real
// (runner.ts, the Agent SDK, macchannel.ts ↔ macagent.ts); `claude` there is a fake that sends what Claude Code 2.1.200
// sends: task_started for the job, and no background_tasks_changed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mactools-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'homes');
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '1500';
// As in macplace.test.ts: no login shell, whose profile could put an installed Claude Code ahead of the fake one.
process.env.SHELL = path.join(dir, 'sh');
fs.writeFileSync(process.env.SHELL, '#!/bin/sh\ncase $1 in -l) shift ;; -l?*) f=-${1#-l}; shift; set -- "$f" "$@" ;; esac\nexec /bin/sh "$@"\n', { mode: 0o755 });
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({ people: [{ id: 'ann', name: 'Ann', logins: ['ann@example.com'], linuxUser: 'td-ann', admin: true, git: { name: 'ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }),
);

const log = path.join(dir, 'report_done.log');
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
let n = 0, started = false, closed = false, over = false, answer = null;
const out = (m) => process.stdout.write(JSON.stringify({ session_id: 's', uuid: 'u-' + ++n, ...m }) + '\\n');
const say = (text) => out({ type: 'assistant', message: { id: 'm-' + n, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: null, usage: {} }, parent_tool_use_id: null });
const result = () => out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', total_cost_usd: 0, usage: {} });
// One of Dreamshift's tools: the request goes out, the answer comes in. Claude Code refuses it once its input closed.
const mcp = (message) => new Promise((resolve, reject) => {
  if (closed) return reject(new Error('Stream closed'));
  answer = resolve;
  out({ type: 'control_request', request_id: 'q-' + ++n, request: { subtype: 'mcp_message', server_name: 'taskdesk', message: { jsonrpc: '2.0', id: n, ...message } } });
});
async function session(m) {
  out({ type: 'system', subtype: 'init', mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default' });
  out({ ...m, isReplay: true });
  await mcp({ method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } } });
  out({ type: 'system', subtype: 'task_started', task_id: 'bg-1', description: 'make build', task_type: 'local_bash' });
  say('The build runs; I go on when it is done.');
  result();
  await new Promise((r) => setTimeout(r, 1000)); // allow: the background job itself; the input must stay open all that time
  out({ type: 'system', subtype: 'task_updated', task_id: 'bg-1', patch: { status: 'completed', end_time: Date.now() } });
  out({ type: 'system', subtype: 'task_notification', task_id: 'bg-1', status: 'completed', output_file: '', summary: 'make build' });
  say('The build is done.');
  const said = await mcp({ method: 'tools/call', params: { name: 'report_done', arguments: { summary: 'The build works.' } } }).then(() => 'answered', (e) => e.message);
  fs.writeFileSync('${log}', said);
  result();
  over = true;
  if (closed) process.exit(0);
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } : {} } });
  else if (m.type === 'control_response') answer?.(m.response);
  else if (m.type === 'user' && !started) { started = true; void session(m); }
}).on('close', () => { closed = true; if (over) process.exit(0); });
`,
);
fs.mkdirSync(path.join(dir, '.local', 'bin'), { recursive: true });
fs.writeFileSync(path.join(dir, '.local', 'bin', 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${fake}'\n`, { mode: 0o755 });
const sock = path.join(dir, 'serve.sock');
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;

const mc = await import('./macchannel.ts');
const agent = await import('./macagent.ts');
await import('./macplace.ts');
const store = await import('./store.ts');
const runner = await import('./runner.ts');
const { asPerson } = await import('./settings.ts');
const { markSocketConn } = await import('./routes/router.ts');

mc.setWhois(async () => ({ node: { id: 'nMac', name: 'anns-mac' }, os: 'macOS', login: 'ann@taskdesk.invalid' }));
const server = http.createServer((_q, r) => r.end());
server.on('connection', markSocketConn);
server.on('upgrade', (req, socket, head) => {
  req.headers['x-forwarded-for'] = '100.64.0.201';
  void mc.handleMacUpgrade(req, socket, head, { person: 'ann', actor: { kind: 'person', person: 'ann' } });
});
await new Promise<void>((r) => server.listen(sock, r));
after(() => {
  agent.stopMacAgent();
  server.close();
});

test('an older Claude Code on the computer: report_done after a background job is answered and the done card shows', async () => {
  agent.startMacAgent();
  await until('pending', () => agent.macAgentStatus().state === 'waiting-for-ok');
  mc.answerPairing('ann', true);
  await until('connected with spawn', () => mc.macCanSpawn('ann'));
  const cwd = path.join(dir, 'homes', 'td-ann', 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.join(dir, 'repo')); // the same folder on the computer
  const t = store.createTask({ prompt: 'Build it', cwd, model: 'claude-sonnet-4-5', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } });
  store.updateTask(t.id, { place: 'my-mac' });
  void asPerson('ann', () => runner.send(t.id, 'Build it', 'continue', 'person', undefined, { person: 'ann' }));
  const said = await until('report_done was called', () => fs.existsSync(log) && fs.readFileSync(log, 'utf8'));
  assert.equal(said, 'answered');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'done'), 'the done card is in the chat');
  await until('the turn ended: the job no longer keeps the session open', () => !store.getTask(t.id)?.busy);
});
