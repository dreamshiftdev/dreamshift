import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completed, splitTyped } from './folderpath.ts';

test('splitTyped: the folder to list and the start of the name', () => {
  assert.deepEqual(splitTyped('~/Des'), { dir: '~/', prefix: 'Des' });
  assert.deepEqual(splitTyped('~/Desktop/Tas'), { dir: '~/Desktop/', prefix: 'Tas' });
  assert.deepEqual(splitTyped('~/Desktop/'), { dir: '~/Desktop/', prefix: '' });
  assert.deepEqual(splitTyped('~'), { dir: '~/', prefix: '' });
  assert.deepEqual(splitTyped('  ~/de  '), { dir: '~/', prefix: 'de' });
  assert.deepEqual(splitTyped('/Users/me/Dev'), { dir: '/Users/me/', prefix: 'Dev' });
  assert.deepEqual(splitTyped('/'), { dir: '/', prefix: '' });
});

test('splitTyped: text that is not a path only filters the list', () => {
  for (const q of ['', 'Taskdesk', 'dev/a', '~bob', '~bob/x']) assert.equal(splitTyped(q), null, q);
});

test('completed: the folder and a slash, so the next level can be typed', () => {
  assert.equal(completed('~/', 'Desktop'), '~/Desktop/');
  assert.deepEqual(splitTyped(completed('~/Desktop/', 'Taskdesk')), { dir: '~/Desktop/Taskdesk/', prefix: '' });
});
