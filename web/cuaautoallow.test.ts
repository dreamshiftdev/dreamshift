import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { autoAllow, type AutoAllowInput } from './cuaautoallow.ts';

const off = { installed: true, accessibility: false, screenRecording: false };
const base: AutoAllowInput = { armed: true, cua: off, installState: 'done', pending: false };

test('opens the permission flow once the install started here has finished and a switch is still off', () => {
  assert.equal(autoAllow(base), 'open');
  assert.equal(autoAllow({ ...base, cua: { ...off, accessibility: true } }), 'open');
  assert.equal(autoAllow({ ...base, cua: { ...off, screenRecording: true } }), 'open');
  // Cua Driver was already there when Install was pressed (the installer answers `present`).
  assert.equal(autoAllow({ ...base, installState: 'present' }), 'open');
});

test('never opens without an install started on this screen (an app start, a reload, a driver already there)', () => {
  for (const installState of ['done', 'present', null, undefined] as const)
    assert.equal(autoAllow({ ...base, armed: false, installState }), 'wait');
});

test('waits while anything is still busy', () => {
  assert.equal(autoAllow({ ...base, installState: 'waiting' }), 'wait');
  assert.equal(autoAllow({ ...base, installState: 'running' }), 'wait');
  assert.equal(autoAllow({ ...base, pending: true }), 'wait');
  assert.equal(autoAllow({ ...base, cua: null }), 'wait');
  // The install is done but the permission probe has not seen the new driver yet.
  assert.equal(autoAllow({ ...base, cua: { ...off, installed: false } }), 'wait');
});

test('does not open when both switches are already on, nor after a failed install', () => {
  assert.equal(autoAllow({ ...base, cua: { installed: true, accessibility: true, screenRecording: true } }), 'disarm');
  assert.equal(autoAllow({ ...base, installState: 'failed' }), 'disarm');
  assert.equal(autoAllow({ ...base, installState: 'failed', cua: { ...off, installed: false } }), 'disarm');
});

test('opens at most once: AllowMac disarms on every verdict but wait, and only Install arms it', () => {
  const src = readFileSync(new URL('./AllowMac.tsx', import.meta.url), 'utf8');
  // The effect disarms before it acts, so a second render cannot open it again.
  assert.match(src, /if \(verdict === 'wait'\) return;\s*autoAllowArmed = false;\s*if \(verdict === 'open'\) void actOnCua\(true\);/);
  // Arming happens only on the install path (isInstalled false), never by the permission flow itself.
  assert.match(src, /const arm = \(state\?: InstallState\) => \{ if \(!isInstalled && /);
  const arms = src.match(/autoAllowArmed = true/g) ?? [];
  assert.equal(arms.length, 1);
  // Module state: starts unarmed at every page load (an app start never opens anything by itself).
  assert.match(src, /^let autoAllowArmed = false;$/m);
});
