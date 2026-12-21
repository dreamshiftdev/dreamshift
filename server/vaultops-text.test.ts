// 1Password SDK vault ops (vaultops.cjs): long item, card and error text stays whole at its limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ops = require('./vaultops.cjs');
const long = (ch: string, n: number) => `${ch.repeat(n - 1)}\u{1F600}tail`;

test('vault ops keep long item, card and error text whole at their limits', async () => {
  const item = {
    id: 'a'.repeat(26),
    title: long('t', 120),
    websites: [{ url: 'https://example.com' }],
    fields: [
      { id: 'username', title: 'username', fieldType: 'Text', value: 'user' },
      { id: 'password', title: 'password', fieldType: 'Concealed', value: 'pw' },
    ],
  };
  assert.equal(ops.loginOf(item).meta.title, 't'.repeat(119));
  const card = {
    id: 'a'.repeat(26),
    title: long('c', 120),
    category: 'CreditCard',
    fields: [
      { id: 'cardnumber', title: 'card number', fieldType: 'CreditCardNumber', value: '4111111111111111' },
      { id: 'cardholder', title: 'cardholder', fieldType: 'Text', value: long('h', 120) },
      { id: 'address', title: 'address', fieldType: 'Address', details: { content: { street: long('s', 200) } } },
    ],
  };
  const c = ops.cardOf(card);
  assert.equal(c.meta.title, 'c'.repeat(119));
  assert.equal(c.secrets.name, 'h'.repeat(119));
  assert.equal(c.secrets.address, 's'.repeat(199));
  const client = {
    items: {
      list: async () => [{ id: item.id, title: item.title, category: 'Login', websites: item.websites, updatedAt: new Date(1).toISOString() }],
      getAll: async () => {
        throw new Error(long('e', 300));
      },
    },
  };
  assert.equal((await ops.overview(client, 'v'))[0].title, 't'.repeat(119));
  assert.equal((await ops.listing(client, 'v', {})).failed, 'e'.repeat(299));
  const badClient = {
    items: {
      create: async () => {
        throw new Error(long('x', 300));
      },
    },
  };
  const changed = await ops.change({}, { v: { client: badClient, vaultId: 'v' } }, { vault: 'v', op: 'create', fields: { username: 'u' } });
  assert.equal(changed.error, 'x'.repeat(299));
});
