// A turn of Codex, Antigravity or an ACP agent gives its shell the chat's id, as a Claude Code session has it:
// cleanup.ts ends what the chat leaves behind by it, and an "Asks you" key needs it with the chat's key
// (secrets.ts readSecretFor). Here on a shared server with no heavy-job slots, which until then were the only thing
// that set the id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-engine-task-env-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_MEMORY = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_HEAVY_SLOTS = 'off';
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// The run-as wrapper: notes each start's arguments and the secrets from stdin, then ends (the launch is all that counts).
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
[ "$cmd" = stop ] && exit 0
user=$1 mode=$2 unit=$3; shift 3
case "$*" in *"login status") echo "Logged in using ChatGPT"; exit 0;; *"mcp list --json") echo '[]'; exit 0;; esac
[ "$mode" = pty ] && exec bash "$@"
all="$*"; n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; printf '%s\\n' "$line" >> "$L/$unit.$mode.secrets"; done
printf '%s\\n' "$all" >> "$L/$unit.$mode.args"
exit 1
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');

const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(
  path.join(data, 'providers.json'),
  JSON.stringify([
    { id: 'codex-test', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] },
    { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [] },
    { id: 'opencode', kind: 'acp', name: 'OpenCode', agent: 'opencode', models: [''] },
  ]),
);
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const { writeProviderKey } = await import('./tokenstore.ts');
writeProviderKey('sam', 'OPENAI_API_KEY', 'oa-sam-test');

const store = await import('./store.ts');
const { send, stop } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
const { mcpTokenFor } = await import('./authz.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

for (const [provider, mode, tag] of [
  ['codex-test', 'codex', (id: string) => `shell_environment_policy.set.TASKDESK_TASK="${id}"`],
  ['antigravity', 'agy', (id: string) => `--env TASKDESK_TASK=${id} `],
  ['opencode', 'acp-opencode', (id: string) => `--env TASKDESK_TASK=${id} `],
] as const) {
  test(`${mode}: a turn carries the chat's id, and its key as a secret`, { timeout: 30_000 }, async () => {
    const t = store.createTask({ prompt: 'p', cwd: work, model: '', provider, owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    const file = (kind: string) => path.join(log, `${unitForTask(t.id)}.${mode}.${kind}`);
    const read = (kind: string) => (fs.existsSync(file(kind)) ? fs.readFileSync(file(kind), 'utf8') : '');
    void send(t.id, 'p', 'continue', 'person', undefined, { person: 'sam' });
    await until(`${mode} started`, () => read('args').includes(tag(t.id)));
    assert.ok(read('secrets').split('\n').includes(`TASKDESK_MCP_TOKEN=${mcpTokenFor(t.id)}`));
    assert.ok(!read('args').includes(mcpTokenFor(t.id)), 'the key is never an argument');
    stop(t.id);
  });
}
