import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openBotDraft, saveBotDraft, type BotDraft } from './botdraft.ts';
import { read, write } from './newdraft.ts';
import { draftKey } from './voicetext.ts';

const typed: BotDraft = { name: 'Release Helper', want: 'Write the release notes', presetId: '', face: 'g:smile:blue', faceTouched: true, level: 0, budget: 50 };

test('the New bot form comes back whole after New task and back (#7874)', () => {
  saveBotDraft(typed);
  // The level too: the text back with Full autonomy instead of the picked Observe only would be worse than an empty form.
  assert.deepEqual(openBotDraft(), typed);
  const { budget: _, ...noBudget } = typed;
  saveBotDraft({ ...typed, budget: undefined });
  assert.deepEqual(openBotDraft(), noBudget);
});

test('a name or a job alone is kept, a created Bot or an emptied form leaves nothing', () => {
  saveBotDraft({ ...typed, want: '' });
  assert.equal(openBotDraft()?.name, 'Release Helper');
  saveBotDraft({ ...typed, name: '' });
  assert.equal(openBotDraft()?.want, 'Write the release notes');
  saveBotDraft({ ...typed, name: ' ', want: '\n' });
  assert.equal(openBotDraft(), null);
  saveBotDraft(typed);
  saveBotDraft();
  assert.equal(openBotDraft(), null);
});

test('a damaged draft opens an empty form', () => {
  const bad = ['{', 'null', '[]', '"text"', JSON.stringify({ name: 'Release Helper' }), JSON.stringify({ ...typed, want: 1 }), JSON.stringify({ ...typed, level: 7 }), JSON.stringify({ ...typed, budget: '50' })];
  for (const stored of bad) {
    write('new-bot-draft', stored);
    assert.equal(openBotDraft(), null, stored);
  }
  saveBotDraft();
});

test('dictated text that waits for the form has a place of its own', () => {
  write(draftKey('hire'), 'and post them');
  saveBotDraft(typed);
  assert.deepEqual(openBotDraft(), typed);
  saveBotDraft();
  assert.equal(read(draftKey('hire')), 'and post them');
  write(draftKey('hire'), null);
});
