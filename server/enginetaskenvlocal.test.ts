// The same on a person's own computer (enginetaskenv.test.ts is the shared server): Antigravity and ACP agents get the
// chat's id and key in their environment, so their shell's `taskdesk secret get` can ask for an "Asks you" key.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-engine-task-env-local-'));
const data = path.join(dir, 'data');
const work = path.join(dir, 'work');
const bin = path.join(dir, '.local', 'bin');
for (const d of [data, work, bin]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_MEMORY = 'off';
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_HEAVY_SLOTS = 'off';

// Stands in for agy and OpenCode: notes what it was started with, then ends.
for (const name of ['agy', 'opencode']) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n[ "$1" = acp ] && echo "$TASKDESK_TASK $TASKDESK_TASK_KEY" >> '${dir}/${name}.env'\nexit 1\n`, { mode: 0o755 });
}
process.env.TASKDESK_ACP_OPENCODE_BIN = path.join(bin, 'opencode');
fs.writeFileSync(
  path.join(data, 'providers.json'),
  JSON.stringify([
    { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [] },
    { id: 'opencode', kind: 'acp', name: 'OpenCode', agent: 'opencode', models: [''] },
  ]),
);

// A system-wide agy (antigravity.ts AGY_SYSTEM) goes before the person's own: hidden, so the stand-in runs on a machine
// that has Antigravity installed too.
const { AGY_SYSTEM } = await import('./antigravity.ts');
const exists = fs.existsSync;
mock.method(fs, 'existsSync', (p: fs.PathLike) => p !== AGY_SYSTEM && exists(p));

const store = await import('./store.ts');
const { send, stop } = await import('./runner.ts');
const { mcpTokenFor } = await import('./authz.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

for (const [provider, name] of [['antigravity', 'agy'], ['opencode', 'opencode']] as const) {
  test(`${name}: a turn on this computer carries the chat's id and key`, { timeout: 30_000 }, async () => {
    const t = store.createTask({ prompt: 'p', cwd: work, model: '', provider });
    const seen = () => (fs.existsSync(path.join(dir, `${name}.env`)) ? fs.readFileSync(path.join(dir, `${name}.env`), 'utf8') : '');
    void send(t.id, 'p', 'continue', 'person');
    await until(`${name} started`, () => seen().includes(`${t.id} ${mcpTokenFor(t.id)}`));
    assert.ok(seen());
    stop(t.id);
  });
}
