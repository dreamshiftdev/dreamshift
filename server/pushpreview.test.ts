// The phone list's preview line (push.ts previewOf) comes from the cards the store keeps while a chat's list is out of
// memory (store.ts askEvents): the same text as from the whole chat, without reading its file again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StackState } from './stack.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pushpreview-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { message, previewOf } = await import('./push.ts');

type Input = Parameters<typeof store.addEvent>[1];
const ask = (question: string, more: object = {}) => ({ kind: 'ask', question, options: [{ label: 'Yes' }], links: [], commands: [], ...more }) as Input;
const done = (summary: string) => ({ kind: 'done', summary, links: [] }) as Input;
const stack = (title: string, state: StackState) => ({ kind: 'stack', title, cards: [{ id: 'c1', question: 'Merge?', links: [], options: [], rev: 1, state }] }) as Input;
const chatter = (t: string) => {
  store.addEvent(t, { kind: 'user', text: 'go on', by: 'person' } as Input);
  store.addEvent(t, { kind: 'tool', name: 'Bash', summary: 'ls', input: JSON.stringify({ command: 'ls' }) } as Input);
  store.addEvent(t, { kind: 'assistant', text: 'Looked at it.' } as Input);
};

/** A task in Needs input with these events, its list then dropped from memory, as after a restart's first pass. */
function waiting(pending: 'ask' | 'done' | 'error' | 'reply', build: (id: string) => void) {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  build(t.id);
  store.updateTask(t.id, { status: 'input', pending, busy: false });
  store.sweepEvents(0);
  assert.equal(store.eventsLoaded(t.id), false);
  return store.getTask(t.id)!;
}

const cases: [string, 'ask' | 'done' | 'error' | 'reply', (id: string) => void, string | null][] = [
  ['the newest done card', 'done', (id) => { store.addEvent(id, done('Old work')); chatter(id); store.addEvent(id, done('Fixed the build')); chatter(id); }, 'Fixed the build'],
  ['the open question', 'ask', (id) => { chatter(id); store.addEvent(id, ask('Deploy now?')); }, 'Deploy now?'],
  ['a done card after the question wins', 'ask', (id) => { store.addEvent(id, ask('Deploy now?')); store.addEvent(id, done('Deployed')); }, null],
  ['the error', 'error', (id) => { chatter(id); store.addEvent(id, { kind: 'error', text: 'Out of disk' } as Input); }, 'Out of disk'],
  ['a rewound done card leaves the one before', 'done', (id) => {
    store.addEvent(id, done('First'));
    const later = store.addEvent(id, done('Rewound'));
    store.patchEvent(id, later.id, { hidden: true });
  }, 'First'],
  ['a waiting decision stack', 'reply', (id) => { chatter(id); store.addEvent(id, stack('Release', 'open')); }, '1 decision waits: Release'],
  ['a decided stack says nothing more', 'reply', (id) => { store.addEvent(id, stack('Release', 'decided')); }, null],
  ['a takeover card is not the person\'s question', 'ask', (id) => {
    store.addEvent(id, ask('Mine?'));
    store.addEvent(id, ask('Take over?', { proposal: { kind: 'takeover' } }));
  }, 'Mine?'],
];

for (const [name, pending, build, want] of cases) {
  test(`preview: ${name}, without reading the chat file again`, () => {
    const task = waiting(pending, build);
    assert.equal(previewOf(task), want);
    assert.equal(store.eventsLoaded(task.id), false, 'answered from the kept cards');
    // The same text as from the whole chat (what previewOf read before).
    assert.deepEqual(message(task, store.askEvents(task.id).filter((e) => !e.hidden)), message(task, store.getEvents(task.id)));
  });
}

test('preview: a fork keeps the cards it copied', () => {
  const from = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  chatter(from.id);
  store.addEvent(from.id, done('Shipped it'));
  const fork = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  store.copyEvents(from.id, fork.id, 'none');
  store.updateTask(fork.id, { status: 'input', pending: 'done', busy: false });
  store.sweepEvents(0);
  assert.equal(previewOf(store.getTask(fork.id)!), 'Shipped it');
  assert.equal(store.eventsLoaded(fork.id), false);
});

test('preview: the kept cards follow a card answered and a card added while the list was out of memory', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const q = store.addEvent(t.id, ask('Deploy now?'));
  store.updateTask(t.id, { status: 'input', pending: 'ask', busy: false });
  store.sweepEvents(0);
  const kept = () => message(store.getTask(t.id)!, store.askEvents(t.id).filter((e) => !e.hidden));
  assert.equal(kept().body, 'Deploy now?');
  // The patch reads the list again and lands on the kept card too; then a new card on the list read again.
  store.patchEvent(t.id, q.id, { answered: true, closed: 'Answered' });
  store.sweepEvents(0);
  store.addEvent(t.id, done('Deployed'));
  store.updateTask(t.id, { pending: 'done' });
  store.sweepEvents(0);
  assert.equal(kept().body, 'Done: Deployed');
  assert.equal(store.eventsLoaded(t.id), false);
  assert.deepEqual(kept(), message(store.getTask(t.id)!, store.getEvents(t.id)));
});
