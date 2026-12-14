// #1693: vault.json / settings.json that parse but have the wrong shape
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wrongshape-'));
process.env.TASKDESK_DATA = data;
process.on('exit', () => fs.rmSync(data, { recursive: true, force: true }));

const vault = await import('./vault.ts');
const { closeAtStart } = await import('./taskapprovals.ts');
const settings = await import('./settings.ts');

const vaultFile = path.join(data, 'vault.json');
const settingsFile = path.join(data, 'settings.json');
const writeVault = (text: string) => {
  fs.writeFileSync(vaultFile, text);
  vault._reload();
};
const brokenCopies = (name: string) => fs.readdirSync(data).filter((f) => f.startsWith(`${name}.broken-`));

test('vault: bad grant entries are skipped and closeAtStart does not throw', () => {
  writeVault(JSON.stringify({ accounts: {}, grants: [null, 'x', [1], { id: 'g1', taskId: 't1', state: 'pending', calls: [null, 'y'] }] }));
  assert.deepEqual(vault.openGrantTaskIds(), ['t1']);
  assert.doesNotThrow(() => closeAtStart());
});

test('vault: accounts as a list or with bad entries', () => {
  writeVault(JSON.stringify({ accounts: [], grants: [] }));
  assert.deepEqual(vault.accountsOf('alice'), []);
  vault._addAccount('alice', 'google', 'me@acme.example');
  // check it actually made it to disk
  vault._reload();
  assert.equal(vault.accountsOf('alice').length, 1);

  writeVault(JSON.stringify({ accounts: { alice: [null], bob: 'x' }, grants: [] }));
  assert.deepEqual(vault.accountsOf('alice'), []);
  assert.deepEqual(vault.accountsOf('bob'), []);
  assert.doesNotThrow(() => vault._addAccount('alice', 'google', 'me@acme.example'));
});

test('vault: a file that is not an object is set aside', () => {
  const before = brokenCopies('vault.json').length;
  writeVault('null');
  assert.deepEqual(vault.openGrantTaskIds(), []);
  assert.equal(brokenCopies('vault.json').length, before + 1);
});

test('settings: wrong shape or non-string name falls back to a default name', () => {
  for (const text of ['null', '[]', '"abc"', '123', '{"name":123}', '{"name":[]}', '{"name":{}}', '{"name":true}']) {
    fs.writeFileSync(settingsFile, text);
    settings._clearCache();
    const s = settings.getSettings(null);
    assert.equal(typeof s.name, 'string', text);
    assert.ok(s.name.length > 0, text);
  }
  fs.writeFileSync(settingsFile, '{"name":"  Ana  "}');
  settings._clearCache();
  assert.equal(settings.getSettings(null).name, 'Ana');
});

test('settings: saving over a non-object file sets it aside first', () => {
  fs.writeFileSync(settingsFile, '"abc"');
  settings._clearCache();
  const before = brokenCopies('settings.json').length;
  settings.saveSettings({ onlyMine: true }, null);
  assert.equal(brokenCopies('settings.json').length, before + 1);
  const written = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>;
  assert.equal(written.onlyMine, true);
  assert.equal(written['0'], undefined);
});
