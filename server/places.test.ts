// A new place's id comes from its name: names in any script get their own id, accents stay part of the word, and the
// same name is still refused as taken.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-places-'));
const data = path.join(dir, 'data');
const file = path.join(data, 'places.json');
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PRIVATE = '0';
after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(file, { force: true }));

const { fetchFiles, listPlaces, removePlace, savePlace } = await import('./places.ts');

const add = (name: string, n: number) => savePlace({ name, ssh: `user@192.0.2.${n}` });

test('names without Latin letters each get their own id', () => {
  const ids = ['Сервер', 'Офис', '東京', 'サーバー', 'Γραφείο', 'অফিস'].map((name, i) => add(name, i + 10).id);
  for (const id of ids) assert.match(id, /^place-[0-9a-f]{8}$/);
  assert.equal(new Set(ids).size, ids.length, ids.join(' '));
  assert.deepEqual(listPlaces().filter((p) => p.id !== 'mac').map((p) => p.name), ['Сервер', 'Офис', '東京', 'サーバー', 'Γραφείο', 'অফিস']);
});

test('the same name is still taken, in any script', () => {
  add('Сервер', 10);
  assert.throws(() => add('Сервер', 11), /already there/);
  add('Build box', 12);
  assert.throws(() => add('build box', 13), /already there/);
});

test('accents stay part of the word; plain names keep their id', () => {
  assert.equal(add('Büro Server', 10).id, 'buro-server');
  assert.equal(add('Straße 5', 11).id, 'strasse-5');
  assert.equal(add('Linux box (home)', 12).id, 'linux-box-home');
  assert.equal(add('A very long name for a build machine in the office', 13).id, 'a-very-long-name-for-a-build-m');
});

test('saving creates the places file, and adding and editing a second place preserve the first', () => {
  assert.equal(fs.existsSync(file), false);
  const first = add('First', 10);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(read(), [first]);

  const second = add('Second', 11);
  assert.deepEqual(read(), [first, second]);
  const edited = savePlace({ ...second, name: 'Edited second', ssh: 'user@192.0.2.12' });
  assert.equal(edited.id, second.id);
  assert.deepEqual(read(), [first, edited]);

  removePlace(edited.id);
  assert.deepEqual(read(), [first]);
});

test('removing a place from a missing file leaves it missing', () => {
  removePlace('missing');
  assert.equal(fs.existsSync(file), false);
});

test('two files of one name for a card, copied from a place in the same millisecond: each keeps its own copy', { skip: process.platform === 'win32' && 'the fake scp is a shell script' }, async () => {
  const place = add('Copies', 14);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fakescp-'));
  // Writes the name of the file it copies; a file called gone.png fails after a part of it arrived.
  fs.writeFileSync(path.join(bin, 'scp'), '#!/bin/sh\nprintf %s "$4" > "$5"\ncase "$4" in *gone.png) exit 1 ;; esac\n', { mode: 0o755 });
  const { PATH } = process.env;
  const { now } = Date;
  const at = now();
  process.env.PATH = `${bin}:${PATH}`;
  Date.now = () => at;
  try {
    const files = ['/srv/before/shot.png', '/srv/after/shot.png', '/srv/gone.png'];
    const got = await fetchFiles(place, files, 't-copies');
    assert.deepEqual(got.slice(0, 2).map((f) => fs.readFileSync(f, 'utf8')), files.slice(0, 2).map((f) => `${place.ssh}:${f}`));
    assert.equal(got[2], files[2], 'a file that cannot be copied keeps its path');
    assert.equal(fs.readdirSync(path.dirname(got[0])).length, 2, 'and leaves nothing behind');
  } finally {
    Date.now = now;
    process.env.PATH = PATH;
    fs.rmSync(bin, { recursive: true, force: true });
    removePlace(place.id);
  }
});
