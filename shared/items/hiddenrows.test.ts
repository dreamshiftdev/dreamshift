import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenRow, isOwnFlagNotice, shownRows } from './hiddenrows.ts';
import { withItems } from './chatitem.ts';

const FLAG = '`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.';
const moved = { id: 'a', at: 1000, kind: 'activity', act: 'provider', text: 'Moved from OpenAI Codex to Google Antigravity 2: OpenAI Codex is out of quota; back to Claude when it has room', labelKey: 'Moved from {from} to {to}: {name} is out of quota; back to {home} when it has room', labelVars: { from: 'OpenAI Codex', to: 'Google Antigravity 2', name: 'OpenAI Codex', home: 'Claude' } };
const note = { id: 'u', at: 1010, kind: 'user', by: 'system', mode: 'continue', text: 'OpenAI Codex ran out of quota (Your workspace is out of credits). Taskdesk moved this chat to Google Antigravity 2. Continue where you stopped.' };

test('Codex hook-trust warning: hidden as a status or error row, with or without backticks', () => {
  assert.ok(isOwnFlagNotice(FLAG));
  assert.ok(isOwnFlagNotice('--dangerously-bypass-hook-trust is enabled.'));
  assert.ok(hiddenRow({ kind: 'status', text: FLAG }));
  assert.ok(hiddenRow({ kind: 'error', text: FLAG }));
  assert.ok(!hiddenRow({ kind: 'assistant', text: FLAG }), 'the agent quoting it stays');
  assert.ok(!hiddenRow({ kind: 'error', text: 'Codex could not finish the turn.' }), 'other Codex errors stay');
});

test('usage-limit move: the agent note right after its activity row is hidden', () => {
  assert.ok(hiddenRow(note, moved));
  const signedOut = { ...note, text: 'OpenAI Codex is signed out (Log in again). Taskdesk moved this chat to Google Antigravity 2. Continue where you stopped.' };
  assert.ok(hiddenRow(signedOut, moved));
  // An old stored event: "task" instead of "chat", with its label already set.
  assert.ok(hiddenRow({ ...note, text: note.text.replace('chat', 'task'), labelKey: '{from} ran out of quota ({why}). Taskdesk moved this task to {to}. Continue where you stopped.', labelVars: { from: 'OpenAI Codex', why: 'x', to: 'Google Antigravity 2' } }, moved));
  // The automatic fallback's move note ("{to} has room while {from} is at its usage limit…").
  const fallback = { ...note, at: 1020, text: 'Google Antigravity 2 has room while OpenAI Codex is at its usage limit. Taskdesk moved this chat to Google Antigravity 2. Continue where you stopped.' };
  assert.ok(hiddenRow(fallback, moved));
  assert.ok(hiddenRow({ ...fallback, labelKey: '{to} has room while {from} is at its usage limit. Taskdesk moved this task to {to}. Continue where you stopped.', labelVars: { from: 'OpenAI Codex', to: 'Google Antigravity 2' } }, moved));
  assert.ok(!hiddenRow({ ...fallback, text: fallback.text.replace('OpenAI Codex', 'Claude') }, moved), 'another move');
});

test('usage-limit move: the note stays when it is the only row of the move', () => {
  assert.ok(!hiddenRow(note, null), 'no row before it (chats from before the activity row)');
  assert.ok(!hiddenRow(note, { id: 'x', at: 1000, kind: 'assistant', text: 'hi' }));
  assert.ok(!hiddenRow(note, { ...moved, labelVars: { ...moved.labelVars, from: 'Claude' } }), 'another move');
  assert.ok(!hiddenRow(note, { ...moved, at: 1010 - 120_000 }), 'far apart');
  assert.ok(!hiddenRow({ ...note, by: 'person' }, moved), 'a person writing the same words');
  const back = { ...note, text: 'OpenAI Codex ran out of quota (x). This chat is back on Claude. Continue where you stopped.' };
  assert.ok(!hiddenRow(back, moved), 'the move back has no activity row: it stays');
});

test('shownRows keeps the order and the same list when nothing is hidden', () => {
  const plain = [moved, { id: 'b', at: 2000, kind: 'assistant', text: 'ok' }];
  assert.equal(shownRows(plain), plain);
  const list = [{ id: 's1', at: 1, kind: 'status', text: FLAG }, { id: 's2', at: 1, kind: 'status', text: FLAG }, moved, note, { id: 'b', at: 2000, kind: 'assistant', text: 'ok' }];
  assert.deepEqual(shownRows(list).map((e) => e.id), ['a', 'b']);
});

test('withItems (every served list, web and phones) leaves the hidden rows out', () => {
  const list = [{ id: 's1', at: 1, kind: 'status', text: FLAG }, moved, note, { id: 'b', at: 2000, kind: 'assistant', text: 'ok' }];
  const served = withItems(list);
  assert.deepEqual(served.map((e) => e.id), ['a', 'b']);
  assert.ok(served.every((e) => 'item' in e));
});
