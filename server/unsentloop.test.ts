// unsentLoopMessage: a restart before a loop turn wrote its session file left the model without the person's message;
// only then does the restart hand that message over instead of the restart note (resumeAfterRestart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unsentloop-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'loop'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { unsentLoopMessage, notRead } = await import('./runner.ts');

const task = (text: string, sessionId: string) => {
  const t = store.createTask({ prompt: text, cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'user', by: 'person', mode: 'continue', text });
  return { id: t.id, sessionId };
};

const writeSession = (sessionId: string, messages: unknown[]) =>
  fs.writeFileSync(path.join(data, 'loop', `${sessionId}.json`), JSON.stringify({ id: sessionId, messages, updatedAt: Date.now() }));

test('a loop session that holds none of the person\'s messages leaves it unsent', () => {
  const cut = task('Count the files', 'loop-a');
  assert.equal(unsentLoopMessage(cut)?.text, 'Count the files');

  // A session file with no messages in it: the model had none of them either.
  const had = task('List the folder', 'loop-b');
  fs.writeFileSync(path.join(data, 'loop', 'loop-b.json'), '{}');
  assert.equal(unsentLoopMessage(had)?.text, 'List the folder');

  // Not the own loop, or incognito: unchanged.
  assert.equal(unsentLoopMessage(task('x', 'claude-session')), null);
  assert.equal(unsentLoopMessage({ ...task('x', 'loop-c'), incognito: true }), null);

  // The agent already answered: nothing is unsent.
  const answered = task('Hi', 'loop-d');
  store.addEvent(answered.id, { kind: 'assistant', text: 'Hello' });
  assert.equal(unsentLoopMessage(answered), null);
});

test('a follow-up a later loop turn took but did not save yet is unsent (#8138)', () => {
  const t = task('Count the files', 'loop-e');
  store.addEvent(t.id, { kind: 'assistant', text: 'Done' });
  const followUp = store.addEvent(t.id, { kind: 'user', by: 'person', mode: 'continue', text: 'Send it to Bob' });

  // The session file from the earlier turn is there, but the follow-up is not in it:
  // the turn took it (its row no longer says Queued) and a restart landed before the loop saved it.
  writeSession('loop-e', [
    { role: 'user', content: 'Count the files' },
    { role: 'assistant', content: 'Done' },
  ]);
  assert.equal(unsentLoopMessage({ id: t.id, sessionId: 'loop-e' })?.id, followUp.id);

  // Saved follow-ups can carry text around the person's words (a reply note, the still-open line):
  // those are in the session already and must not be delivered a second time.
  writeSession('loop-e', [
    { role: 'user', content: 'Count the files' },
    { role: 'assistant', content: 'Done' },
    { role: 'user', content: 'Send it to Bob\n\n[note]' },
  ]);
  assert.equal(unsentLoopMessage({ id: t.id, sessionId: 'loop-e' }), null);

  // The same words twice count twice: saved once is not saved for the second sending.
  const twice = task('yes', 'loop-f');
  store.addEvent(twice.id, { kind: 'assistant', text: 'ok' });
  store.addEvent(twice.id, { kind: 'user', by: 'person', mode: 'continue', text: 'yes' });
  writeSession('loop-f', [
    { role: 'user', content: 'yes' },
    { role: 'assistant', content: 'ok' },
  ]);
  assert.equal(unsentLoopMessage(twice)?.text, 'yes');
  writeSession('loop-f', [
    { role: 'user', content: 'yes' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'yes' },
  ]);
  assert.equal(unsentLoopMessage(twice), null);

  // /compact is never saved as a user message of the loop session: unchanged, the restart note goes.
  const compact = task('/compact', 'loop-g');
  writeSession('loop-g', [
    { role: 'user', content: 'before' },
    { role: 'assistant', content: 'hi' },
  ]);
  assert.equal(unsentLoopMessage(compact), null);
});

test('a restart recovers only queued rows that no other list holds (#3719)', () => {
  const { id } = task('Run the tests', 'claude-session');
  const row = (text: string) => store.addEvent(id, { kind: 'user', by: 'person', mode: 'continue', text, queued: true });
  const lost = row('Keep the API');
  const kept = row('Run lint');
  store.updateTask(id, { unread: [{ text: 'Run lint', evIds: [kept.id] }] });
  assert.deepEqual(notRead(store.getTask(id)!, []), [{ text: 'Keep the API', evIds: [lost.id] }]);
});
