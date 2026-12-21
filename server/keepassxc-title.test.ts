// A KeePassXC entry's title (keepassxc.ts listOf/itemOf), kept apart from pwmanagers.test.ts so it stays a small
// pure check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listOf } from './keepassxc.ts';

test('listOf keeps a long KeePass title whole at 120 characters', () => {
  const all = [{ id: 'e1', group: ['Work'], fields: { Title: `${'t'.repeat(119)}\u{1F600}tail`, URL: 'https://example.com' } }];
  assert.equal(listOf(all, 'Work')[0]?.title, 't'.repeat(119));
});
