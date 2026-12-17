// A person added in Settings › Team gets a server browser without a restart of the service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { person } from './testservice.ts';
import { until } from './testuntil.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-newperson-'));
process.env.TASKDESK_DATA = TMP;
process.env.TASKDESK_BROWSER_HOST = '0';
// The profile and its endpoint count here, not the Chrome: a stand-in that ends at once does.
process.env.TASKDESK_BROWSER_BIN = process.execPath;
const { browserUp, hasProfile, startBrowsers, stopBrowsers } = await import('./browser.ts');
const { PEOPLE_FILE, reloadPeopleLive } = await import('./people.ts');
after(async () => {
  await stopBrowsers();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('a person added while the service runs gets a server browser', async () => {
  const people = (...list: object[]) => fs.writeFileSync(PEOPLE_FILE, JSON.stringify({ people: list }));
  people(person('ann', 'Ann', true));
  await startBrowsers();
  assert.ok(hasProfile('ann'));
  people(person('ann', 'Ann', true), person('bob', 'Bob', false));
  reloadPeopleLive();
  await until('Bob has a server browser', () => hasProfile('bob') && browserUp('bob'), 5_000);
});
