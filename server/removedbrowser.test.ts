// A person removed from a shared server keeps no server browser: their Chrome ends with the removal, also in the browser
// host, which keeps every Chrome through a restart of the service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { person } from './testservice.ts';
import { until } from './testuntil.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-rmbrowser-'));
const SOCK = path.join(TMP, 'host.sock');
fs.writeFileSync(path.join(TMP, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));
// A stand-in for Chrome: runs until it is told to close.
const bin = path.join(TMP, 'chrome.cjs');
fs.writeFileSync(bin, `#!${process.execPath}\nif (!process.argv.includes('--version')) require('fs').createReadStream(null, { fd: 3 }).on('data', (d) => String(d).includes('Browser.close') && process.exit());\n`, { mode: 0o755 });
Object.assign(process.env, { TASKDESK_DATA: TMP, TASKDESK_BROWSER_HOST_SOCKET: SOCK, TASKDESK_BROWSER_BIN: bin, TASKDESK_BROWSER_HEADLESS: '1' });
const { BROWSER_DIR, hasProfile, startBrowsers, stopBrowsers } = await import('./browser.ts');
const { Browser, startHost } = await import('./browserhost.ts');
const { dropPerson } = await import('./people.ts');
const host = startHost(SOCK);
const runs = (id: string) => !!host.browsers.get(id)?.alive();
after(async () => {
  await stopBrowsers();
  await Promise.all([...host.browsers.values()].map((b) => b.stop()));
  host.server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('the Chrome of a removed person ends, in the browser host too; the others keep theirs', async () => {
  // Cara was taken out of people.json while the service was off: the host still runs her Chrome.
  const cara = new Browser('cara');
  host.browsers.set('cara', cara);
  await cara.ensure({ op: 'ensure', name: 'cara', bin, dir: path.join(BROWSER_DIR, 'profiles', 'cara'), args: [] });
  await startBrowsers();
  await until('Ann and Bob have a browser', () => runs('ann') && runs('bob'));
  await until('Cara’s Chrome ends at the service’s start', () => !runs('cara'));

  assert.ok(dropPerson('bob')); // Settings › Team › Remove from server
  await until('Bob’s Chrome ends', () => !runs('bob'));
  assert.equal(hasProfile('bob'), false);
  assert.ok(runs('ann'));
});
