// Shared sounds: anyone may add one and remove their own; an admin may remove anyone's. That admin override is the
// admin person's own click, never an admin's task agent's (actor agent or via): an agent must not delete a teammate's
// custom notification sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sounds-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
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
const { addSound, soundFile } = await import('./sounds.ts');

const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(200)]);
const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const annVia: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' }, via: 't1' };

test('an admin agent cannot delete a teammate\'s shared sound; the admin person still can', async () => {
  const sound = addSound(wav, 'Bob chime', 'bob', data);
  const file = path.join(data, 'sounds', `${sound.id}.bin`);
  assert.equal(fs.existsSync(file), true);
  const listForAgent = await callApi(annAgent, 'GET', '/api/sounds');
  const rowForAgent = (listForAgent.body as { id: string; removable: boolean }[]).find((s) => s.id === sound.id);
  assert.equal(rowForAgent?.removable, false, 'an agent is not shown removable for a teammate\'s sound');

  for (const [who, ctx] of [['agent', annAgent], ['via', annVia]] as const) {
    const r = await callApi(ctx, 'DELETE', `/api/sounds/${sound.id}`);
    assert.equal(r.status, 403, `${who}: ${JSON.stringify(r.body)}`);
    assert.equal(fs.existsSync(file), true, `${who}: the sound file is still there`);
    assert.ok(soundFile(sound.id, data), `${who}: the sound is still listed`);
  }
  const asAdmin = await callApi(ann, 'DELETE', `/api/sounds/${sound.id}`);
  assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
  assert.equal(fs.existsSync(file), false, 'the admin person delete removes it');
});
