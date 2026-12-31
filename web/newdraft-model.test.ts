import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftModel, offeredSelection, openDraft, readWaiting, saveDraft, saveWaiting, write } from './newdraft.ts';

test('an unfinished chat keeps its model and effort until sent or cleared (#7594)', () => {
  const selection = { pick: { provider: 'claude', model: 'haiku' }, traits: { effort: 'low' } };
  saveDraft('Check totals', null, undefined, undefined, undefined, undefined, false, selection);
  assert.deepEqual(openDraft([]).draft.selection, selection);
  saveDraft();
  saveDraft('Next chat');
  assert.equal(openDraft([]).draft.selection, undefined);
  write('new-draft:selection', '{');
  assert.deepEqual(openDraft([]).draft, { text: 'Next chat', project: null });
  saveDraft();
});

test('restore only a model still offered by its original, ready provider', () => {
  const saved = { pick: { provider: 'local', model: 'small' } };
  const model = { provider: 'local', id: 'small', label: 'Small' };
  assert.equal(offeredSelection(saved, [model], ['local']), saved);
  assert.equal(offeredSelection(saved, [model], []), undefined);
  assert.equal(offeredSelection(saved, [{ ...model, provider: 'other' }], ['local']), undefined);
  assert.equal(offeredSelection(saved, [], ['local']), undefined);
});

test('Automatic mode stays with its own project when a draft is parked', () => {
  const selection = { pick: { provider: 'auto', model: 'auto' }, autoMode: 'quality' as const };
  saveDraft('Review', 'A', undefined, undefined, undefined, undefined, false, selection);
  const { parked, draft } = openDraft([], 'B');
  assert.equal(draft.selection, undefined);
  assert.ok(parked);
  saveWaiting([parked]);
  saveDraft();
  assert.deepEqual(offeredSelection(openDraft(readWaiting(), 'A').draft.selection, [], []), selection);
  saveWaiting([]);
});

test('a slow or failed catalog cannot silently send the default or erase a saved pick', () => {
  const saved = { pick: { provider: 'claude', model: 'haiku' }, traits: { effort: 'low' } };
  const automatic = { pick: { provider: 'auto', model: 'auto' }, autoMode: 'quality' as const };
  for (const state of ['loading', 'failed'] as const) {
    assert.deepEqual(draftModel(saved, undefined, state, [], []), { selection: saved, blocked: true });
    assert.deepEqual(draftModel(saved, automatic, state, [], []), { selection: automatic, blocked: false });
    assert.equal(draftModel(undefined, undefined, state, [], []).blocked, false);
    assert.equal(draftModel(automatic, undefined, state, [], []).blocked, false);
  }
  const catalog = [{ provider: 'claude', id: 'haiku', label: 'Haiku' }];
  assert.deepEqual(draftModel(saved, undefined, 'ready', catalog, ['claude']), { selection: saved, blocked: false });
  assert.deepEqual(draftModel(saved, undefined, 'ready', [], ['claude']), { selection: undefined, blocked: false });
  assert.equal(draftModel(saved, automatic, 'ready', catalog, ['claude']).selection, automatic);
});

test('a manual pick retains its effort and the separate Automatic routing preference', () => {
  const selection = { pick: { provider: 'claude', model: 'haiku' }, traits: { effort: 'low' }, autoMode: 'quality' as const };
  saveDraft('Compare', null, undefined, undefined, undefined, undefined, false, selection);
  assert.deepEqual(openDraft([]).draft.selection, selection);
  saveDraft();
});
