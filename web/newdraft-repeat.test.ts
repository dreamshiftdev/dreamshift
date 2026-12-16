import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notStarted, openDraft, readWaiting, rescueStart, saveDraft, saveWaiting, write } from './newdraft.ts';
import { REPEAT_OFF, toCron, type Repeat } from './repeat.ts';


test('a refused custom repeat stays with its waiting draft and the next retry (#3804)', () => {
  // Do not validate stored cron here: this is exactly the input the server refused.
  const repeat: Repeat = { ...REPEAT_OFF, kind: 'cron', cron: '0 25 * * *' };
  const failed = { text: 'Check the totals', project: 'Reports', repeat };
  const newerRepeat: Repeat = { ...REPEAT_OFF, kind: 'week', weekday: 4, time: '14:30' };
  saveWaiting([{ ...failed, error: 'Invalid cron' }]);
  saveDraft('Write release notes', 'Docs', undefined, undefined, newerRepeat);
  assert.equal(toCron(openDraft(readWaiting()).repeat ?? REPEAT_OFF), '30 14 * * 4');

  saveDraft();
  const restored = openDraft(readWaiting());
  saveWaiting([]);
  saveDraft(restored.text, restored.project, restored.folder, restored.id, restored.repeat);
  assert.deepEqual(restored, failed);
  assert.equal(toCron(restored.repeat ?? REPEAT_OFF), repeat.cron);
  assert.deepEqual(openDraft([]), failed);

  // The person can explicitly turn it off, or start a different task, without inheriting this schedule.
  saveDraft(restored.text, restored.project, undefined, undefined, REPEAT_OFF);
  assert.equal(openDraft([]).repeat, undefined);
  saveDraft();
  assert.deepEqual(openDraft([]), { text: '', project: null });
});

test('a reload during creation keeps the exact repeat picker choice and id', () => {
  const repeat: Repeat = { ...REPEAT_OFF, kind: 'cron', cron: '0 9 * * 1-5' };
  const d = { text: 'Check the totals', project: null, id: 'repeat-start', repeat };
  saveDraft();
  saveWaiting(rescueStart([], d));
  const restored = openDraft(readWaiting());
  saveDraft(restored.text, restored.project, restored.folder, restored.id, restored.repeat);
  assert.deepEqual(restored, d); // The same cron would also fit the weekday picker, but retain Custom.
  assert.deepEqual(openDraft([]), d);
  assert.deepEqual(notStarted(readWaiting(), (id) => id === d.id), []);
  saveDraft();
  saveWaiting([]);
});

test('old or malformed stored repeat choices do not discard the other draft fields', () => {
  saveDraft('Check the totals', 'Reports');
  write('new-draft:repeat', '{bad json');
  assert.deepEqual(openDraft([]), { text: 'Check the totals', project: 'Reports' });
  write('new-draft:waiting', JSON.stringify([
    { text: 'Old draft', project: null },
    { text: 'Bad schedule', project: null, repeat: { kind: 'week' } },
  ]));
  assert.deepEqual(readWaiting(), [{ text: 'Old draft', project: null }, { text: 'Bad schedule', project: null }]);
  saveDraft();
  saveWaiting([]);
});
