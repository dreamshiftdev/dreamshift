import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uiCaps, type CapsInput } from './caps.ts';

const base: CapsInput = {
  mode: 'mac',
  multiplayer: false,
  person: null,
  linkedServer: null,
  mobileListening: false,
  pushConfigured: false,
  dictationInstalled: false,
  voice: true,
  loginVaults: false,
  vaultProviders: 0,
  macOS: true,
  sudoersReady: () => false,
  incognito: false,
  bots: false,
};

test('a plain Mac without anything set up: only what needs nothing', () => {
  assert.deepEqual(uiCaps(base), {
    multiplayer: false, admin: true, serverLinked: false, mobile: false, push: false, dictation: false, voice: true,
    logins: false, vault: false, awake: true, awakeReady: false, incognito: false, bots: false, mesh: false,
  });
});

test('a Mac linked to a server: pairing and push go through the server', () => {
  const c = uiCaps({ ...base, linkedServer: 'https://myserver.tailXXXX.ts.net' });
  assert.equal(c.serverLinked, true);
  assert.equal(c.mobile, true);
  assert.equal(c.push, true);
});

test('keep awake: ready only on a Mac with the sudoers rule; a server never asks sudo', () => {
  assert.equal(uiCaps({ ...base, sudoersReady: () => true }).awakeReady, true);
  let asked = false;
  const c = uiCaps({ ...base, mode: 'server', sudoersReady: () => ((asked = true), true) });
  assert.equal(c.awakeReady, false);
  assert.equal(asked, false);
});

test('keep awake: a local service on Windows or Linux has no keep awake and never asks sudo', () => {
  let asked = false;
  const c = uiCaps({ ...base, macOS: false, sudoersReady: () => ((asked = true), true) });
  assert.equal(c.awake, false);
  assert.equal(c.awakeReady, false);
  assert.equal(asked, false);
});

test('a shared server with everything set up (our own setup)', () => {
  const c = uiCaps({
    ...base, mode: 'server', multiplayer: true, person: { admin: true }, linkedServer: 'https://x.example', mobileListening: true,
    pushConfigured: true, dictationInstalled: true, loginVaults: true, vaultProviders: 2, incognito: true,
  });
  assert.deepEqual(c, {
    multiplayer: true, admin: true, serverLinked: false, mobile: true, push: true, dictation: true, voice: true,
    logins: true, vault: true, awake: false, awakeReady: false, incognito: true, bots: false, mesh: false,
  });
});

test('multiplayer: only the admin is admin; logins and vault are server features', () => {
  assert.equal(uiCaps({ ...base, mode: 'server', multiplayer: true, person: { admin: false } }).admin, false);
  assert.equal(uiCaps({ ...base, mode: 'server', multiplayer: true, person: null }).admin, false);
  assert.equal(uiCaps({ ...base, loginVaults: true, vaultProviders: 1, incognito: true }).logins, false);
  assert.equal(uiCaps({ ...base, vaultProviders: 1 }).vault, false);
});

test('voice input off: the person\'s own switch, next to whether transcription is set up', () => {
  const c = uiCaps({ ...base, dictationInstalled: true, voice: false });
  assert.equal(c.dictation, true);
  assert.equal(c.voice, false);
});
