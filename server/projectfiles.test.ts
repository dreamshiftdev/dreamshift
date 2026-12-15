// Project text files (projectfiles.ts): small references a person keeps on a project, stored by hash per person and
// project, up to 10 files. Listing, adding, the limit, removing, keeping people and projects apart, and a broken file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A data folder of its own before the import, as in prompts.test.ts, so the test can look at what lands on disk.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-projectfiles-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;

const { addProjectFile, projectFiles, projectFileList, removeProjectFile } = await import('./projectfiles.ts');

const stored = () => path.join(data, 'project-files');
const storedFiles = () => (fs.existsSync(stored()) ? fs.readdirSync(stored()).sort() : []);

test('a project with no files lists nothing and writes nothing', () => {
  assert.deepEqual(projectFiles('ann', 'empty'), []);
  assert.deepEqual(projectFileList('ann', 'empty'), []);
  assert.deepEqual(storedFiles(), []);
});

test('added files come back in order; the list gives id and name only, never the text', () => {
  assert.equal(addProjectFile('ann', 'p1', 'brief.md', '# Brief\nShip on Friday.'), true);
  assert.equal(addProjectFile('ann', 'p1', 'notes.txt', 'second'), true);
  const files = projectFiles('ann', 'p1');
  assert.deepEqual(files.map((f) => [f.name, f.text]), [['brief.md', '# Brief\nShip on Friday.'], ['notes.txt', 'second']]);
  assert.notEqual(files[0].id, files[1].id);
  assert.deepEqual(projectFileList('ann', 'p1'), files.map(({ id, name }) => ({ id, name })));
  assert.ok(projectFileList('ann', 'p1').every((f) => !('text' in f)));
});

test('stored by hash under project-files, never under the name a person gave', () => {
  assert.equal(addProjectFile('ann', 'p-name', '../../escape.md', 'x'), true);
  for (const f of storedFiles()) assert.match(f, /^[0-9a-f]{64}\.json$/);
  assert.equal(fs.existsSync(path.join(data, 'escape.md')), false);
  assert.equal(fs.existsSync(path.join(dir, 'escape.md')), false);
  assert.equal(projectFiles('ann', 'p-name')[0].name, '../../escape.md', 'the name stays a label');
});

test('people and projects are kept apart, the single-user owner (null) too', () => {
  addProjectFile('ann', 'shared-id', 'ann.md', 'ann');
  addProjectFile('bob', 'shared-id', 'bob.md', 'bob');
  addProjectFile(null, 'shared-id', 'solo.md', 'solo');
  addProjectFile('ann', 'other', 'other.md', 'other');
  assert.deepEqual(projectFiles('ann', 'shared-id').map((f) => f.name), ['ann.md']);
  assert.deepEqual(projectFiles('bob', 'shared-id').map((f) => f.name), ['bob.md']);
  assert.deepEqual(projectFiles(null, 'shared-id').map((f) => f.name), ['solo.md']);
  assert.deepEqual(projectFiles('ann', 'other').map((f) => f.name), ['other.md']);
  // The owner "null" as a string is a person of that name, not the single-user owner.
  assert.deepEqual(projectFiles('null', 'shared-id'), []);
});

test('a project holds up to 10 files: the 11th is refused and nothing changes', () => {
  for (let i = 1; i <= 10; i++) assert.equal(addProjectFile('ann', 'full', `f${i}.md`, `text ${i}`), true, `file ${i}`);
  const before = projectFiles('ann', 'full');
  assert.equal(addProjectFile('ann', 'full', 'f11.md', 'one too many'), false);
  assert.deepEqual(projectFiles('ann', 'full'), before);
  // The limit is per project: another project of the same person still takes files.
  assert.equal(addProjectFile('ann', 'not-full', 'a.md', 'a'), true);
  // Removing one makes room again.
  removeProjectFile('ann', 'full', before[0].id);
  assert.equal(addProjectFile('ann', 'full', 'f11.md', 'fits now'), true);
  assert.deepEqual(projectFiles('ann', 'full').map((f) => f.name), [...before.slice(1).map((f) => f.name), 'f11.md']);
});

test('remove takes out only that file; an unknown id or another project changes nothing', () => {
  addProjectFile('ann', 'rm', 'keep.md', 'keep');
  addProjectFile('ann', 'rm', 'drop.md', 'drop');
  addProjectFile('bob', 'rm', 'bob.md', 'bob');
  const [keep, drop] = projectFiles('ann', 'rm');
  const bobs = projectFiles('bob', 'rm');

  removeProjectFile('bob', 'rm', drop.id);
  assert.equal(projectFiles('ann', 'rm').length, 2, "bob cannot remove ann's file by its id");

  const files = storedFiles();
  const mtimes = files.map((f) => fs.statSync(path.join(stored(), f)).mtimeMs);
  removeProjectFile('ann', 'rm', 'no-such-id');
  assert.deepEqual(storedFiles(), files);
  assert.deepEqual(files.map((f) => fs.statSync(path.join(stored(), f)).mtimeMs), mtimes, 'an unknown id writes nothing');

  removeProjectFile('ann', 'rm', drop.id);
  assert.deepEqual(projectFiles('ann', 'rm'), [keep]);
  assert.deepEqual(projectFiles('bob', 'rm'), bobs);
});

test('a broken file reads as no files and is set aside, not written over', (t) => {
  t.mock.method(console, 'error', () => {}); // setAside logs the broken file; keep the test output quiet
  const before = new Set(storedFiles());
  addProjectFile('ann', 'broken', 'a.md', 'a');
  const added = storedFiles().filter((f) => !before.has(f));
  assert.equal(added.length, 1, 'one new file for the project');
  const [file] = added;
  fs.writeFileSync(path.join(stored(), file), '{ not json');
  assert.deepEqual(projectFiles('ann', 'broken'), []);
  assert.equal(fs.existsSync(path.join(stored(), file)), false, 'moved out of the way');
  const aside = fs.readdirSync(stored()).filter((f) => f.startsWith(`${file}.broken-`));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(stored(), aside[0]), 'utf8'), '{ not json', 'kept as it was');
  // A new file starts a fresh list.
  assert.equal(addProjectFile('ann', 'broken', 'b.md', 'b'), true);
  assert.deepEqual(projectFiles('ann', 'broken').map((f) => f.name), ['b.md']);
});
