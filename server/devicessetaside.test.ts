// seen-devices.json (the Versions list per person): a file that does not read is kept aside, not overwritten by the
// next device report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-devices-setaside-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_MOBILE = '0';

const raw = '{"ann":[{"kind":"desktop"';
fs.writeFileSync(path.join(data, 'seen-devices.json'), raw);
const { seenDevices } = await import('./devices.ts');

test('a damaged seen-devices.json is kept aside instead of starting empty over it', () => {
  assert.deepEqual(seenDevices('ann', 100), []);
  const kept = fs.readdirSync(data).filter((n) => n.startsWith('seen-devices.json.broken-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(data, kept[0]), 'utf8'), raw);
});
