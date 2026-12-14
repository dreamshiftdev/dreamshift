import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDelta, chatLoadError, newerVersion, openChatToLoad, reloadOnReconnect } from './chatload.ts';

test('a failed chat load names the task and the reason', () => {
  assert.equal(chatLoadError('t1', 'The operation timed out.'), 'Chat t1 did not load: The operation timed out.');
});

test('after a reconnect the open chat and failed chats load again, not only loaded ones (#1322)', () => {
  // The open chat never loaded (its first load failed): it is not among the loaded ones but must load again.
  assert.deepEqual(reloadOnReconnect(['a', 'b'], 'c', ['c', 'd']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(reloadOnReconnect(['a'], 'a', []), ['a']);
  assert.deepEqual(reloadOnReconnect([], null, []), []);
});

test('the open chat loads ahead only while the task list has its task', () => {
  const inList = (id: string) => ['a', 'b'].includes(id);
  assert.equal(openChatToLoad('a', inList), 'a');
  // Saved as the open task at the last start, deleted on another device since: "No such task", so no load.
  assert.equal(openChatToLoad('gone', inList), null);
  assert.equal(openChatToLoad(null, inList), null);
  assert.equal(openChatToLoad(undefined, inList), null);
});

test('versions: a higher rev of the same process is newer, another process always', () => {
  assert.equal(newerVersion('a1.5', 'a1.4'), true);
  assert.equal(newerVersion('a1.4', 'a1.5'), false);
  assert.equal(newerVersion('a1.10', 'a1.9'), true);
  assert.equal(newerVersion('b2.1', 'a1.9'), true);
  assert.equal(newerVersion('a1.1', undefined), true);
  assert.equal(newerVersion(undefined, 'a1.1'), false);
});

test('a delta changes events in place, adds new ones at the end and drops hidden ones', () => {
  const a = { id: 'a', t: 1 };
  const b = { id: 'b', t: 1 };
  const c = { id: 'c', t: 1 };
  const list = [a, b, c];
  const b2 = { id: 'b', t: 2 };
  const d = { id: 'd', t: 1 };
  const out = applyDelta(list, { events: [b2, d], removed: ['c'] });
  assert.deepEqual(out, [a, b2, d]);
  assert.equal(out[0], a, 'unchanged events stay the same objects');
  assert.equal(applyDelta(list, { events: [], removed: [] }), list, 'an empty delta keeps the list');
});
