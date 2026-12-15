import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SettingsId } from './Settings.tsx';
import { closePageForTerm, reopenPageForTerm } from './termsettings.ts';

test('a full-screen Settings page closes for the terminal and is remembered', () => {
  assert.equal(closePageForTerm('connector-github', false), 'connector-github');
  assert.equal(closePageForTerm('logins', false), 'logins');
});

test('beside the chat the page stays (the sheet shows in the chat column)', () => {
  assert.equal(closePageForTerm('connector-github', true), null);
});

test('no Settings open: nothing to close, nothing to remember', () => {
  assert.equal(closePageForTerm(null, false), null);
  assert.equal(closePageForTerm(null, true), null);
});

test('the page comes back when the terminal ends', () => {
  assert.equal(reopenPageForTerm('connector-github', false), 'connector-github');
});

test('Settings the person opened meanwhile is never stomped', () => {
  assert.equal(reopenPageForTerm('connector-github', true), null);
  assert.equal(reopenPageForTerm(null, false), null);
  assert.equal(reopenPageForTerm(null, true), null);
});

test('one-shot: the remembered page is the caller’s ref, so a second end brings nothing back', () => {
  // The caller clears its ref before it asks (web/App.tsx `endTermFromSettings`); here: the same page cannot come
  // back twice from one remembered value.
  let saved: SettingsId | null = 'connector-github';
  const end = (): SettingsId | null => {
    const back = saved;
    saved = null;
    return reopenPageForTerm(back, false);
  };
  assert.equal(end(), 'connector-github');
  assert.equal(end(), null);
});
