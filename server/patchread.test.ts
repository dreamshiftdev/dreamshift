// A patch to a chat whose event file cannot be read at that moment (a transient EMFILE/EIO/EISDIR) must not be
// silently dropped: `storedEvents` returns an uncached [] on a failed read, and `patchEvent` used to find no event
// and return without writing or queueing anything, losing an answer/close/result for good. The patch stays pending
// and is applied as soon as the chat can be read again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-patchread-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');

test('a patch made while the event file cannot be read is applied when it can be read again', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const ask = store.addEvent(t.id, { kind: 'ask', question: 'Ship it?', options: [], links: [], commands: [] });
  assert.ok(store.sweepEvents(0) >= 1);
  assert.equal(store.eventsLoaded(t.id), false, 'dropped from memory, the next patch reads the file');

  const file = path.join(dir, 'data', 'events', `${t.id}.jsonl`);
  const moved = `${file}.away`;
  fs.renameSync(file, moved);
  // A directory where the chat file belongs makes readFileSync fail with EISDIR (both retries of readEventsText).
  fs.mkdirSync(file);
  try {
    // The answer arrives while the chat cannot be read: the read fails, so store [] and finds no event.
    store.patchEvent(t.id, ask.id, { answered: true });
    assert.equal(store.eventsLoaded(t.id), false, 'a failed read is not cached as an empty chat');
  } finally {
    fs.rmdirSync(file);
    fs.renameSync(moved, file);
  }

  // The next read works: the answer must be there, not lost.
  const reloaded = store.getEvents(t.id).find((e) => e.id === ask.id) as { answered?: boolean } | undefined;
  assert.equal(reloaded?.answered, true, 'the answer is not dropped');

  // And it is on disk as a patch line: after another unload the file reads the same.
  assert.ok(store.sweepEvents(0) >= 1);
  assert.equal(store.eventsLoaded(t.id), false);
  const fromDisk = store.getEvents(t.id).find((e) => e.id === ask.id) as { answered?: boolean } | undefined;
  assert.equal(fromDisk?.answered, true, 'the patch was written to the chat file');
});
