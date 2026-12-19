// chromeinstalled.ts: where "Google Chrome is installed" looks, per platform. The lookups are injected, so the test
// needs no Chrome on the machine it runs on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeInstalled } from './chromeinstalled.ts';

const has = (...files: string[]) => (f: string) => files.includes(f);

test('Linux: the deb and rpm paths count', () => {
  for (const bin of ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/chrome'])
    assert.equal(chromeInstalled({ platform: 'linux', exists: has(bin), pathEnv: '' }), true, bin);
});

test('Linux: a Chrome found only on the PATH counts', () => {
  assert.equal(chromeInstalled({ platform: 'linux', pathEnv: '/home/alice/bin:/opt/tools', exists: has('/opt/tools/google-chrome') }), true);
  assert.equal(chromeInstalled({ platform: 'linux', pathEnv: '/opt/tools', exists: has('/opt/tools/google-chrome-stable') }), true);
});

test('Linux: Chromium and the macOS app do not count', () => {
  const exists = has('/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/Applications/Google Chrome.app');
  assert.equal(chromeInstalled({ platform: 'linux', pathEnv: '/usr/bin:/snap/bin', exists }), false);
});

test('Linux: nothing installed, and an empty PATH, are false', () => {
  assert.equal(chromeInstalled({ platform: 'linux', pathEnv: '', exists: () => false }), false);
  assert.equal(chromeInstalled({ platform: 'linux', pathEnv: '/usr/bin:/bin', exists: () => false }), false);
});

test('macOS: the app in /Applications or in the home folder counts, as before', () => {
  assert.equal(chromeInstalled({ platform: 'darwin', home: '/Users/alice', exists: has('/Applications/Google Chrome.app') }), true);
  assert.equal(chromeInstalled({ platform: 'darwin', home: '/Users/alice', exists: has('/Users/alice/Applications/Google Chrome.app') }), true);
  assert.equal(chromeInstalled({ platform: 'darwin', home: '/Users/alice', exists: () => false }), false);
});

test('macOS: a Linux Chrome path does not count (nothing changes there)', () => {
  assert.equal(chromeInstalled({ platform: 'darwin', home: '/Users/alice', exists: has('/usr/bin/google-chrome') }), false);
});

test('other platforms keep the old check: the macOS paths only', () => {
  assert.equal(chromeInstalled({ platform: 'win32', home: 'C:/Users/alice', exists: has('/usr/bin/google-chrome') }), false);
  assert.equal(chromeInstalled({ platform: 'win32', home: 'C:/Users/alice', exists: has('/Applications/Google Chrome.app') }), true);
});
