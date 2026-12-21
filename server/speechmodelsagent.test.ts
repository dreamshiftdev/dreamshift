// Speech models live once on the machine (hundreds of MB under one folder shared by every person). Deleting or
// cancelling their download is a machine change, only the person's own click (an admin on a shared server); a task
// agent must not be able to wipe or stop them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-speech-agent-'));
const data = path.join(dir, 'data');
const models = path.join(dir, 'models');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(models, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SPEECH_MODELS = models;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];

const person = (id: string, name: string, admin: boolean) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));

const { callApi } = await import('./tools.ts');
const { SPEECH_MODELS } = await import('./speech/catalog.ts');
const m = SPEECH_MODELS[0]!;
const modelFile = path.join(models, path.basename(m.filename));
const partFile = `${modelFile}.part`;
const okFile = `${modelFile}.ok`;
const clear = () => {
  for (const f of [modelFile, partFile, okFile]) fs.rmSync(f, { force: true });
};
const seed = () => {
  clear();
  fs.writeFileSync(modelFile, 'model bytes');
  fs.writeFileSync(partFile, 'partial');
  fs.writeFileSync(okFile, m.sha256);
};
const adminAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const adminVia: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' }, via: 't1' };
const adminPerson: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const modelPath = (action: string) => `/api/speech/models/${encodeURIComponent(m.id)}/${action}`;

test('an agent cannot delete or cancel shared speech models; the admin person still can', async () => {
  seed();
  const delAsAgent = await callApi(adminAgent, 'POST', modelPath('delete'), {});
  assert.equal(delAsAgent.status, 403, JSON.stringify({ actor: 'agent', body: delAsAgent.body }));
  const delVia = await callApi(adminVia, 'POST', modelPath('delete'), {});
  assert.equal(delVia.status, 403, JSON.stringify({ actor: 'via', body: delVia.body }));
  assert.equal(fs.existsSync(modelFile), true, 'the installed model file is still there');
  assert.equal(fs.existsSync(partFile), true, 'the partial download is still there');

  const cancelAsAgent = await callApi(adminAgent, 'POST', modelPath('cancel'), {});
  assert.equal(cancelAsAgent.status, 403, JSON.stringify({ actor: 'agent-cancel', body: cancelAsAgent.body }));
  const cancelVia = await callApi(adminVia, 'POST', modelPath('cancel'), {});
  assert.equal(cancelVia.status, 403, JSON.stringify({ actor: 'via-cancel', body: cancelVia.body }));

  const delAsPerson = await callApi(adminPerson, 'POST', modelPath('delete'), {});
  assert.equal(delAsPerson.status, 200, JSON.stringify(delAsPerson.body));
  assert.equal(fs.existsSync(modelFile), false, 'the admin person delete removes it');
  assert.equal(fs.existsSync(partFile), false, 'and its partial download');
});
