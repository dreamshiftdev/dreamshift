import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdReply, reloadNow, replyHeld, type ReloadState } from './updatereload.ts';

const IDLE = 15_000;
const page = (s: Partial<ReloadState>): ReloadState => ({ away: false, idleMs: 0, field: false, reply: false, replyHeld: false, voice: false, ...s });

test('a new build loads in the background or after a while without input', () => {
  assert.equal(reloadNow(page({}), IDLE), false);
  assert.equal(reloadNow(page({ idleMs: IDLE + 1 }), IDLE), true);
  assert.equal(reloadNow(page({ away: true }), IDLE), true);
});

test('an open reply box that holds nothing gives way in the background, not in front of the person', () => {
  assert.equal(reloadNow(page({ reply: true, away: true }), IDLE), true);
  assert.equal(reloadNow(page({ reply: true, idleMs: IDLE + 1 }), IDLE), false);
  assert.equal(reloadNow(page({ reply: true, away: true, replyHeld: true }), IDLE), false);
});

test('a field or a recording always waits', () => {
  assert.equal(reloadNow(page({ field: true, away: true }), IDLE), false);
  assert.equal(reloadNow(page({ voice: true, away: true }), IDLE), false);
  assert.equal(reloadNow(page({ voice: true, idleMs: IDLE + 1 }), IDLE), false);
});

test('a reply box holds until it lets go', () => {
  const empty = holdReply(false);
  assert.equal(replyHeld(), false);
  const full = holdReply(true);
  const other = holdReply(true);
  assert.equal(replyHeld(), true);
  full();
  assert.equal(replyHeld(), true);
  other();
  empty();
  assert.equal(replyHeld(), false);
});
