// The icon fetcher's address check (connectoricons.ts `privateAddress`): what the service must never fetch from,
// also when the address hides in an IPv6 form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-icons-'));
process.env.TASKDESK_DATA = dir;
const { privateAddress } = await import('./connectoricons.ts');
const { internalAddress } = await import('./netaddr.ts');

test('an address of the server itself is refused, also in its IPv6 spellings', () => {
  // The deprecated IPv4-compatible form (::a.b.c.d): the repo's own rule (netaddr.ts) blocks ::/96 for it.
  assert.equal(internalAddress('::127.0.0.1'), true);
  assert.equal(privateAddress('::127.0.0.1'), true);
  assert.equal(privateAddress('::7f00:1'), true, 'the same, in hex');
  assert.equal(privateAddress('::ffff:127.0.0.1'), true);
  assert.equal(privateAddress('127.0.0.1'), true);
  assert.equal(privateAddress('10.1.2.3'), true);
  // A public address and a name (checked by its addresses) pass the address rule.
  assert.equal(privateAddress('2606:4700:4700::1111'), false);
  assert.equal(privateAddress('93.184.216.34'), false);
  assert.equal(privateAddress('example.com'), true, 'not an address: never fetched as one');
});
