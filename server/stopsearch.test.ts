// Stop while Taskdesk looks for another subscription after a failed turn or usage limit (#3911): the task stays
// Stopped (one "Stopped" row) and no turn starts on another subscription.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stopsearch-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '1500';
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

const fakeClaude = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fakeClaude,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG, first = unit.endsWith('.0');
const ev = (s) => fs.appendFileSync(L + '/' + unit + '.events', s.replace(/\\n/g, ' ') + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = 's-' + unit;
const msg = (role, content) => ({ type: role, message: { id: 'm-' + Math.random(), type: 'message', role, model: 'x', content, stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + Math.random() });
const read = (m) => { out({ type: 'user', message: m.message, session_id: sid, parent_tool_use_id: null, uuid: m.uuid, isReplay: true }); ev('read:' + m.message.content); };
let inited = false;
const startTurn = (m) => {
  if (!inited) { inited = true; out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + Math.random() }); }
  read(m);
  out(msg('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep' } }]));
  const timer = setInterval(() => {
    if (fs.existsSync(L + '/' + unit + '.fail')) { process.stderr.write(fs.readFileSync(L + '/' + unit + '.fail', 'utf8') + '\\n'); process.exit(1); }
    if (fs.existsSync(L + '/' + unit + '.limit')) {
      clearInterval(timer);
      out({ ...msg('assistant', [{ type: 'text', text: "You've hit your session limit" }]), error: 'rate_limit' });
      out({ type: 'result', subtype: 'success', is_error: true, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
      return;
    }
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(timer);
    out(msg('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]));
    out(msg('assistant', [{ type: 'text', text: 'done' }]));
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
  }, 50);
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user') {
    startTurn(m);
  }
});
process.stdin.on('end', () => { if (!first) process.exit(0); });
process.on('SIGTERM', () => process.exit(0));
`,
);

const fakeCodex = path.join(dir, 'fake-codex.mjs');
fs.writeFileSync(
  fakeCodex,
  `import fs from 'node:fs';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
process.stdin.resume();
process.stdin.on('end', () => {
  out({ type: 'thread.started', thread_id: 'th-' + unit.split('.')[0] });
  out({ type: 'turn.started' });
  const t = setInterval(() => {
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(t);
    out({ type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done' } });
    out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
    process.exit(0);
  }, 50);
});
process.on('SIGTERM', () => process.exit(0));
`,
);

fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
case "$unit" in td-judge-*) exit 0 ;; esac
if [ "$mode" = codex ]; then
  case "$*" in
    *"login status") [ -e "$L/slow-login" ] && sleep 2; echo "Logged in using ChatGPT"; exit 0;;
    *"mcp list --json") echo '[]'; exit 0;;
    *app-server*) exit 1;;
  esac
fi
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
if [ "$mode" = pty ]; then [ "$1" = -- ] && shift; exec bash "$@"; fi
if [ "$mode" = codex ]; then
  k=$(ls "$L" | grep -c "^$unit\\.codex\\.[0-9]*\\.start$")
  touch "$L/$unit.codex.$k.start"
  FAKE_UNIT=$unit.codex.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeCodex}'
fi
k=$(ls "$L" | grep -c "^$unit\\.[0-9]*\\.events$")
touch "$L/$unit.$k.events"
FAKE_UNIT=$unit.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeClaude}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'empty-secrets');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-plan', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));

const store = await import('./store.ts');
const { send, stop, isRunning } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const SAM = { person: 'sam' };
const reads = (unit: string, k: number) => {
  const f = path.join(log, `${unit}.${k}.events`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').trim().split('\n').filter((l) => l.startsWith('read:')).map((l) => l.slice('read:'.length));
};
const sessions = (unit: string) => fs.readdirSync(log).filter((f) => new RegExp(`^${unit}\\.codex\\.\\d+\\.start$`).test(f)).length;
const stoppedRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity' && e.text === 'Stopped').length;
const taskState = (id: string) => ({ status: store.getTask(id)?.status, pending: store.getTask(id)?.pending });

async function working() {
  const t = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  const unit = unitForTask(t.id);
  void send(t.id, 'start the long job', 'continue', 'person', undefined, SAM);
  await until('the engine read the first message', () => reads(unit, 0).some((r) => r.includes('start the long job')));
  return { id: t.id, unit };
}

describe('Stop while Taskdesk looks for another subscription', () => {
  // The usage-limit case comes last because it marks the Claude account as limited.
  for (const [name, file, text] of [['a failed turn', 'fail', 'some engine failure'], ['a usage limit', 'limit', '']] as const)
    test(`after ${name}: the task stays Stopped, no turn starts`, async () => {
      fs.writeFileSync(path.join(log, 'slow-login'), '');
      const { id, unit } = await working();
      fs.writeFileSync(path.join(log, `${unit}.0.${file}`), text);
      await until('the turn ended', () => !isRunning(id));
      assert.equal(taskState(id).status, 'working'); // the search runs
      stop(id);
      await new Promise((r) => setTimeout(r, 4_000));
      const got = { ...taskState(id), stopped: stoppedRows(id), codex: sessions(unit) };
      stop(id);
      await until('no turn runs', () => !isRunning(id));
      assert.deepEqual(got, { status: 'input', pending: 'stopped', stopped: 1, codex: 0 });
    });
});
