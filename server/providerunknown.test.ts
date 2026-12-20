// A saved provider this version does not know (a kind or an ACP agent of a newer version, before a switch to an older
// update channel) stays in providers.json when another provider is added, changed or removed (providers.ts save).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-providerunknown-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const file = path.join(dir, 'data', 'providers.json');
const newerKind = { id: 'future', kind: 'future-engine', name: 'Future engine', models: ['f-1'] };
const newerAgent = { id: 'future-agent', kind: 'acp', agent: 'future-agent', name: 'Future agent', models: [] };
fs.writeFileSync(file, JSON.stringify([newerKind, newerAgent], null, 2));

const { addProvider, listProviders, removeProvider, updateProvider } = await import('./providers.ts');
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')) as { id: string }[];

test('providers of a newer version are hidden here but survive add, update and remove of others', async () => {
  assert.deepEqual(listProviders().map((p) => p.id), ['claude']);

  const p = addProvider({ kind: 'ollama', name: 'Local', baseUrl: 'http://127.0.0.1:11434' });
  assert.deepEqual(saved().map((x) => x.id).sort(), ['future', 'future-agent', p.id].sort());

  updateProvider(p.id, { name: 'Local 2' });
  assert.deepEqual(saved().map((x) => x.id).sort(), ['future', 'future-agent', p.id].sort());

  await removeProvider(p.id);
  assert.deepEqual(saved(), [newerKind, newerAgent]);
  assert.deepEqual(listProviders().map((x) => x.id), ['claude']);
});
