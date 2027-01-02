// A quick call (the dictation clean-up) on a subscription with several accounts runs on one that is signed in, on a
// shared server against a fake sudo, a fake run-as wrapper and a fake Codex.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-quickaccount-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
for (const d of [data, log]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
delete process.env.OPENAI_API_KEY;
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
// Codex per account: signed in while the file in-<account> is there; each answer is written to `ran`.
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
[ "$1" = start ] || exit 0
mode=$3; shift 4
n=0 account=
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  case "$1" in
    --secrets) n=$2 ;;
    --account) account=$2 ;;
  esac
  shift
done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
[ "$mode" = codex ] || exit 0
case "$*" in
  *"login status") echo "$account" >> "$L/checked"; if [ -e "$L/in-$account" ]; then echo "Logged in using ChatGPT"; exit 0; fi; echo "Not logged in"; exit 1 ;;
  *app-server*) exit 0 ;;
esac
cat >/dev/null
echo "$account" >> "$L/ran"
[ -e "$L/in-$account" ] || exit 1
echo '{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"clean"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":0,"cached_input_tokens":0,"output_tokens":0}}'
`,
  { mode: 0o755 },
);
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam'), person('kim')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify(['codex-2', 'codex-4', 'codex-5'].map((id) => ({ id, kind: 'codex', name: id, key: 'OPENAI_API_KEY', models: [''] }))));
const signIn = (account: string, on: boolean) => (on ? fs.writeFileSync(path.join(log, `in-${account}`), '') : fs.rmSync(path.join(log, `in-${account}`), { force: true }));

const { providerShares } = await import('./providersharing.ts');
const { providerCleanup } = await import('./speech/llm.ts');
const { invalidateProviderStatus } = await import('./providers.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const lines = (f: string) => (fs.existsSync(path.join(log, f)) ? fs.readFileSync(path.join(log, f), 'utf8').trim().split('\n') : []);
const clean = (provider: string) => providerCleanup({ provider, model: 'gpt-mini' }, 'system', 'some words to clean', 'sam');

test('a clean-up on Codex runs on a signed-in account when the first one is signed out', async () => {
  // codex-2 is a teammate's own sign-in; sam has codex-4 and codex-5.
  providerShares.observe('codex-2', 'kim');
  for (const id of ['codex-4', 'codex-5']) {
    providerShares.observe(id, 'sam');
    signIn(id, true);
  }
  assert.equal(await clean('codex-2'), 'clean');
  assert.deepEqual(lines('ran'), ['codex-4']);

  // The next one goes there at once, also from a pick that names the removed first account's id.
  const checks = lines('checked').length;
  assert.equal(await clean('codex-2'), 'clean');
  assert.equal(lines('checked').length, checks, 'no new sign-in checks');
  assert.equal(await clean('codex'), 'clean');
  assert.deepEqual(lines('ran'), ['codex-4', 'codex-4', 'codex-4']);

  // Signed out since: that call fails, the one after it finds the next account.
  signIn('codex-4', false);
  invalidateProviderStatus();
  await assert.rejects(clean('codex-2'));
  assert.equal(await clean('codex-2'), 'clean');
  assert.equal(lines('ran').at(-1), 'codex-5');
});
