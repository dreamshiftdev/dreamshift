// A to-do's title and notes while another window saves the same to-do (web/fielddraft.ts, #7592).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftToSave, fieldDraft, followSaved, saveFieldDraft } from './fielddraft.ts';

const typed = (saved: string, text: string) => ({ ...fieldDraft(saved), text });

test('a save from another window does not replace what you are typing, and leaving the field saves yours', () => {
  const d = followSaved(typed('agreed', 'agreed NEW DRAFT'), 'saved by B');
  assert.equal(d.text, 'agreed NEW DRAFT');
  assert.equal(draftToSave(d, 'saved by B'), 'agreed NEW DRAFT');
});

test('a field keeps typed text until a failed save comes back, then settles after success', async () => {
  const draft = typed('old notes', 'typed while down');
  let field = draft;
  assert.equal(await saveFieldDraft(draft, 'old notes', () => Promise.reject(new Error('503')), (text) => (field = fieldDraft(text))), false);
  assert.equal(field.text, 'typed while down');
  assert.equal(await saveFieldDraft(draft, 'old notes', () => Promise.resolve(true), (text) => (field = fieldDraft(text))), true);
  assert.equal(field.text, 'typed while down');
  assert.deepEqual(field, fieldDraft('typed while down'));
});
