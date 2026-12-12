// A person's settings file is shared with serveraccounts.ts (accountOrder): saving a setting must keep it.
// Also requestUrl (routes/router.ts): a request line that is no valid URL must not throw.
// Also serveraccounts.ts: an accounts.json or settings.json that does not read is kept, not saved over (#1639).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-settings-'));
process.env.TASKDESK_DATA = data;
process.on('exit', () => fs.rmSync(data, { recursive: true, force: true }));
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({
    people: [{ id: 'ana', name: 'Ana', logins: ['ana@example.com'], linuxUser: 'td-ana', admin: true, git: { name: 'Ana', email: 'ana@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }],
  }),
);
const people = await import('./people.ts');
people.reloadPeople();
const settings = await import('./settings.ts');
const accounts = await import('./serveraccounts.ts');
const { requestUrl } = await import('./routes/router.ts');

test('saving a setting keeps the account order of the same file', () => {
  accounts.writePersonOrder('ana', ['work', 'private']);
  settings.saveSettings({ onlyMine: true }, 'ana');
  assert.deepEqual(accounts.readPersonOrder('ana'), ['work', 'private']);
  assert.equal(settings.getSettings('ana').onlyMine, true);
  // and the other way round
  accounts.writePersonOrder('ana', ['private']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'people', 'ana', 'settings.json'), 'utf8')).onlyMine, true);
});

test('saving a setting tells that person\'s open windows to read them again', async () => {
  const { onChange } = await import('./store.ts');
  const seen: unknown[] = [];
  const off = onChange((m) => seen.push(m));
  settings.saveSettings({ onlyMine: false }, 'ana');
  off();
  assert.deepEqual(seen.filter((m) => (m as { type?: string }).type === 'settings'), [{ type: 'settings', person: 'ana' }]);
});

test('language defaults to en and saves per person', () => {
  assert.equal(settings.getSettings('ana').language, 'en');
  settings.saveSettings({ language: 'de' }, 'ana');
  assert.equal(settings.getSettings('ana').language, 'de');
  assert.equal(settings.languageOf('fr'), 'en');
  settings.saveSettings({ language: 'en' }, 'ana');
  assert.equal(settings.getSettings('ana').language, 'en');
});

test('requestUrl: a bad request line gives null instead of throwing', () => {
  const req = (url: string) => ({ url }) as http.IncomingMessage;
  assert.equal(requestUrl(req('//a:b')), null);
  assert.equal(requestUrl(req('/api/tasks?x=1'))?.pathname, '/api/tasks');
});

test('fullContext: off by default, each person their own', () => {
  assert.equal(settings.getSettings('ana').fullContext, false);
  settings.saveSettings({ fullContext: true }, 'ana');
  assert.equal(settings.getSettings('ana').fullContext, true);
  settings.saveSettings({ fullContext: false }, 'ana');
  assert.equal(settings.getSettings('ana').fullContext, false);
});

test('loadRegistry: a missing accounts.json starts empty, a cut-off one throws and stays as it is', () => {
  const file = path.join(data, 'accounts.json');
  assert.deepEqual(accounts.loadRegistry(), { accounts: [] });
  const cut = '{"accounts":[{"id":"acme","label":"ACME","owner":"company","sharedWith":["*"]},{"id":"side","owner":"ana"';
  fs.writeFileSync(file, cut);
  assert.throws(() => accounts.loadRegistry(), /^Error: The account registry \(accounts\.json\) does not read: /);
  assert.equal(fs.readFileSync(file, 'utf8'), cut);
  fs.rmSync(file);
});

test('writePersonOrder: a cut-off settings.json is kept and the order is not saved', () => {
  const file = path.join(data, 'people', 'bob', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cut = '{"name":"Bob","onboardedAt":123,"accountOrder":["work"';
  fs.writeFileSync(file, cut);
  assert.throws(() => accounts.writePersonOrder('bob', ['private']), /^Error: Your settings file does not read, so the order was not saved: /);
  assert.equal(fs.readFileSync(file, 'utf8'), cut);
});
