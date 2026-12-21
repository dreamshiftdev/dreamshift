// Website logins (server/sitelogins.ts): long request texts, card amounts and vault labels keep whole characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sitelogins-text-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const sl = await import('./sitelogins.ts');

test('request texts, card amounts and vault labels keep whole characters at their limits', () => {
  const token = `ops_${'A'.repeat(60)}`;
  const v = sl.putVault('alice', { name: 'Server', account: `${'a'.repeat(199)}\u{1F600}tail`, tier: 'free', token });
  assert.equal(v.account, 'a'.repeat(199));
  const r = sl.requestLogin({
    person: 'alice',
    taskId: 't1',
    taskTitle: `${'q'.repeat(89)}\u{1F600}tail`,
    reason: `${'r'.repeat(299)}\u{1F600}tail`,
    site: 'example.com',
    host: 'example.com',
    vaults: [v.slug],
    item: { vault: v.slug, id: 'aaaaaaaaaabbbbbb', title: 'Login' },
  });
  assert.equal(r.grant.reason, 'r'.repeat(299));
  assert.equal(r.grant.taskTitle, 'q'.repeat(89));
  const c = sl.requestCard({
    person: 'alice',
    taskId: 't1',
    taskTitle: 'x',
    reason: 'pay',
    site: 'shop.example',
    host: 'shop.example',
    card: { vault: v.slug, id: 'cccccccccccccc', title: 'Card', last4: '4242' },
    amount: `${'9'.repeat(39)}\u{1F600}tail`,
    submit: false,
  });
  assert.equal(c.amount, '9'.repeat(39));
  assert.equal(sl.cardAmount(`${'8'.repeat(39)}\u{1F600}tail`), '8'.repeat(39));
});
