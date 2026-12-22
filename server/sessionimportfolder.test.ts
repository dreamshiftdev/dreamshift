// Bring in sessions: an imported task's folder must stay inside the person's home on a shared server, also when a
// session's recorded cwd or home contains `..` or points to another folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-importfolder-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'people');
const home = path.resolve(dir, 'people', 'td-bob');
const outside = path.resolve(dir, 'people', 'td-ann');
fs.mkdirSync(path.join(home, 'Source', 'app'), { recursive: true });
fs.mkdirSync(outside, { recursive: true });

const { importFolder, localFolder } = await import('./sessionimport.ts');
const bob = { linuxUser: 'td-bob' };

test('a computer session folder never maps outside the home through ..', () => {
  const macHome = path.join(dir, 'mac', 'Users', 'a');
  const raw = macHome + path.sep + '..' + path.sep + '..' + path.sep + 'outside';
  // Before the fix this mapped to <dir>/outside and was accepted because it exists.
  assert.equal(localFolder(raw, macHome, home, () => true), home);
  assert.equal(localFolder(path.join(macHome, 'Source', 'app'), macHome, home, () => true), path.resolve(home, 'Source', 'app'));
});

test('a session folder on this server outside the person home falls back to home', () => {
  assert.equal(importFolder({ cwd: outside, home: '/Users/a' }, false, home, bob), home);
  assert.equal(importFolder({ cwd: path.join(home, 'Source', 'app'), home: '/Users/a' }, false, home, bob), path.resolve(home, 'Source', 'app'));
  // A computer's folder that tries to leave the home through its recorded home also falls back.
  assert.equal(importFolder({ cwd: '/Users/a/../../outside', home: '/Users/a' }, true, home, bob, () => true), home);
});
