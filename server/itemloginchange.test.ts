// Website logins one by one (server/itemlogins.ts): long change fields and secrets keep whole characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { cleanChange, cleanSecrets } = await import('./itemlogins.ts');

test('cleanChange and cleanSecrets keep long fields whole at their limits', () => {
  const change = cleanChange({
    op: 'create',
    vault: 'work',
    fields: {
      title: `${'t'.repeat(119)}\u{1F600}tail`,
      url: `https://example.com/${'u'.repeat(479)}\u{1F600}tail`,
      username: `${'n'.repeat(199)}\u{1F600}tail`,
      password: `${'p'.repeat(499)}\u{1F600}tail`,
      notes: `${'x'.repeat(1999)}\u{1F600}tail`,
    },
  });
  assert.equal(change.op, 'create');
  if (change.op !== 'create') return;
  assert.equal(change.fields.title, 't'.repeat(119));
  assert.equal(change.fields.url, `https://example.com/${'u'.repeat(479)}`);
  assert.equal(change.fields.username, 'n'.repeat(199));
  assert.equal(change.fields.password, 'p'.repeat(499));
  assert.equal(change.fields.notes, 'x'.repeat(1999));

  const secrets = cleanSecrets({
    username: `${'u'.repeat(499)}\u{1F600}tail`,
    password: `${'q'.repeat(1999)}\u{1F600}tail`,
    otp: `${'o'.repeat(999)}\u{1F600}tail`,
  });
  assert.equal(secrets?.username, 'u'.repeat(499));
  assert.equal(secrets?.password, 'q'.repeat(1999));
  assert.equal(secrets?.otp, 'o'.repeat(999));
});
