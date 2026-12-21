// A settings read that fails for a reason other than ENOENT (a transient directory/lock error) must not cache defaults
// that the next save writes over the person's real settings file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-settings-read-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const person = { id: 'cat', name: 'Cat', linuxUser: 'td-cat', admin: false, git: { name: 'Cat', email: 'cat@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const settings = await import('./settings.ts');

test('a failed settings read is not cached as defaults that overwrite the real file on the next save', () => {
  const file = path.join(data, 'people', 'cat', 'settings.json');
  // Reading a directory fails with EISDIR, not ENOENT: getSettings shows defaults, but must not cache them as the file.
  fs.mkdirSync(file, { recursive: true });
  assert.equal(settings.getSettings('cat').language, 'en');
  fs.rmdirSync(file);
  // The file reads fine again with the person's real settings.
  fs.writeFileSync(file, JSON.stringify({ language: 'de', place: 'server-1', onlyMine: true, timeZone: 'Europe/Berlin', keepAwake: false }));
  settings.saveSettings({ keepAwake: true }, 'cat');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  assert.equal(saved.keepAwake, true, 'the requested change is saved');
  assert.equal(saved.language, 'de', 'language was not reset to the default');
  assert.equal(saved.place, 'server-1');
  assert.equal(saved.onlyMine, true);
  assert.equal(saved.timeZone, 'Europe/Berlin');
});
