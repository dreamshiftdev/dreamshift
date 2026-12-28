// A reload or a closed tab never blurs the field: the To-dos detail panel saves what is still unsaved then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unsavedText } from './issueunsaved.ts';

test('unsavedText gives typed notes and title that are not saved yet', () => {
  assert.deepEqual(unsavedText({ text: 'test' }, 'test', 'hello'), { notes: 'hello' });
  assert.deepEqual(unsavedText({ text: 'test', notes: 'a' }, ' renamed ', 'a'), { title: 'renamed' });
});

test('unsavedText saves nothing when nothing changed, and keeps the old title over an empty one', () => {
  assert.equal(unsavedText({ text: 'test' }, 'test', ''), null);
  assert.equal(unsavedText({ text: 'test', notes: 'a' }, '   ', 'a'), null);
});
