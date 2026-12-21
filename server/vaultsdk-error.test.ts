// The 1Password SDK error message (vaultsdk.ts `msg`), tested without the real SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as vsdk from './vaultsdk.ts';

test('overview keeps a long 1Password error message whole at 300 characters', async () => {
  vsdk._setSdk(
    async () => ({ createClient: async () => ({ vaults: { list: async () => [] }, items: {} }) }),
    {
      vaultOf: async () => ({ id: 'v1', title: 'Work' }),
      overview: async () => {
        throw new Error(`${'e'.repeat(288)}\u{1F600}tail`);
      },
    } as never,
  );
  await assert.rejects(vsdk.overview('tok-vaultsdk-error-test', 'Work'), (e: Error) => {
    assert.equal(e.message, `1Password: ${'e'.repeat(288)}`);
    return true;
  });
});
