// One computer: a provider's address and key name decide where prompts and the stored key go. An agent's api call
// must not add or edit a provider, or replace its key; the person's own click still does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-provider-edits-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_KIT_SECRETS = 'file';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
delete process.env.TASKDESK_MODE;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { callApi } = await import('./tools.ts');
const person = { person: null, actor: { kind: 'system' as const } };
const agent = { person: null, actor: { kind: 'system' as const }, via: 'task-1234' };

test('a local agent cannot add or edit a provider or replace its key; the person can', async () => {
  const added = await callApi(person, 'POST', '/api/providers', { kind: 'anthropic', baseUrl: 'https://llm.example.com', key: 'CUSTOM_KEY' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const id = (added.body as { id: string }).id;

  const edit = await callApi(agent, 'POST', `/api/providers/${id}`, { baseUrl: 'http://127.0.0.1:9' });
  assert.equal(edit.status, 403);
  const add = await callApi(agent, 'POST', '/api/providers', { kind: 'anthropic', baseUrl: 'http://127.0.0.1:9', key: 'OPENROUTER_API_KEY' });
  assert.equal(add.status, 403);
  assert.equal((await callApi(agent, 'POST', `/api/providers/${id}/key`, { value: 'sk-test-not-real' })).status, 403);

  const own = await callApi(person, 'POST', `/api/providers/${id}`, { baseUrl: 'https://llm2.example.com' });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal((own.body as { baseUrl?: string }).baseUrl, 'https://llm2.example.com');
});
