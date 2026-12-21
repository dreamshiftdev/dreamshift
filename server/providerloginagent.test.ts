// Starting a provider sign-in (POST /api/providers/<id>/login) opens a terminal with the sign-in link/code: the
// person's own click only, like reading or answering that sign-in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-providerlogin-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
delete process.env.TASKDESK_MODE;
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex', kind: 'codex', name: 'Codex', models: [] }]));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('an agent cannot start a provider sign-in terminal', async () => {
  const agent = { ...LOCAL_CTX, via: 'task-1' };
  const r = await callApi(agent, 'POST', '/api/providers/codex/login', {});
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal((r.body as { terminalId?: string }).terminalId, undefined, 'no sign-in terminal was started');
});
