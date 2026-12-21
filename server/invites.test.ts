// The invited-people list (invites.ts): a stored name read back keeps whole characters at its limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-invites-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
const people = path.join(process.env.TASKDESK_DATA, 'people');
fs.mkdirSync(people, { recursive: true });
fs.writeFileSync(path.join(people, 'invited.json'), JSON.stringify({ alice: { name: `${'a'.repeat(59)}\u{1F600}tail`, admin: false, at: 1 } }));
const inv = await import('./invites.ts');

test('invitedList keeps a long invited name whole at 60 characters', () => {
  inv.resetInvitedForTest();
  assert.equal(inv.invitedList().alice.name, 'a'.repeat(59));
});
