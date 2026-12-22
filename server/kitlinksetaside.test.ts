// kit-links.json (each person's kit key hash): a file that does not read is kept aside instead of being overwritten
// by the next new kit key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kitlinks-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_MOBILE = '0';

const raw = '{"ann":{"hash":"abc"';
fs.writeFileSync(path.join(data, 'kit-links.json'), raw);
const kl = await import('./kitlink.ts');

test('a damaged kit-links.json is kept aside before a new key is saved', () => {
  const key = kl.newKitKey('bob');
  assert.equal(kl.personOfKitKey(key), 'bob');
  const kept = fs.readdirSync(data).filter((n) => n.startsWith('kit-links.json.broken-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(data, kept[0]), 'utf8'), raw);
});
