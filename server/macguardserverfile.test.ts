// The server's mac-guard.json (grants and open Computer-guard requests): a file that does not read is kept aside
// instead of being saved over as an empty list on the next request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guardserver-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_HOME = dir;
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_MODE = 'server';

const guard = await import('./macguard.ts');
const file = path.join(data, 'mac-guard.json');
const raw = '[{"id":"g1","state":"pending","person":"ann","taskId":"t1"';
fs.writeFileSync(file, raw);

test('a damaged mac-guard.json is kept aside before starting with an empty list', () => {
  assert.deepEqual(guard.macGrantsOf(null), []);
  const kept = fs.readdirSync(data).filter((n) => n.startsWith('mac-guard.json.broken-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(data, kept[0]), 'utf8'), raw);
});
