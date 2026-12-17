// A paired computer renamed in Settings › Environments keeps that display name in Load history and Chrome status.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macname-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CHROME_STORE_VERSION = '0.5.0.4';
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({
    people: [{ id: 'ann', name: 'Ann', linuxUser: 'td-ann', admin: true, git: { name: 'Ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }],
  }),
);
const paired = { id: 'nMac', name: 'anns-mac', label: 'Ann’s MacBook Pro', customName: 'Work Laptop', pairedAt: 1, platform: 'mac' };
fs.writeFileSync(
  path.join(data, 'mac.json'),
  JSON.stringify({ macs: { ann: paired }, all: { ann: [paired] }, primary: { ann: 'nMac' }, pending: {}, pendingAll: {}, multi: true }),
);
const { callApi } = await import('./tools.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };

test('Load history and Chrome status report a paired computer by its custom name, not its host name', async () => {
  const h = await callApi(ann, 'GET', '/api/system/history?days=1');
  assert.equal(h.status, 200);
  assert.deepEqual((h.body as { computer: unknown }).computer, { name: 'Work Laptop' });
  const b = await callApi(ann, 'GET', '/api/chromebridge');
  assert.equal(b.status, 200);
  const pc = (b.body as { computer: { name: string; platform: string; online: boolean } }).computer;
  assert.equal(pc.name, 'Work Laptop');
  assert.equal(pc.platform, 'mac');
  // Import from your computer and the sign-in-on-computer flows use the same name.
  const imp = await callApi(ann, 'GET', '/api/import-computer');
  assert.equal(imp.status, 200);
  assert.equal((imp.body as { computer: { name: string } }).computer.name, 'Work Laptop');
});
