import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, type Settings } from './api.ts';
import { getFavorites, loadFavorites, toggleFavorite } from './modelfavorites.ts';
import type { Fav } from './modelpicker.ts';

test('a failed favorite save rolls back only without a newer toggle or refresh', async ({ mock }) => {
  const [alpha, beta, gamma] = ['alpha', 'beta', 'gamma'].map((model) => ({ provider: 'claude', model }));
  let saved: Fav[] = [];
  let reply = Promise.resolve();
  mock.method(api, 'settings', async () => ({ favorites: saved } as Settings));
  mock.method(api, 'setFavorites', async (next: Fav[]) => {
    const pending = reply;
    reply = Promise.resolve();
    await pending;
    saved = next;
    return { favorites: saved };
  });
  const hold = () => {
    let reject!: (error: Error) => void;
    reply = new Promise<void>((_, fail) => { reject = fail; });
    return reject;
  };

  await loadFavorites();
  const alphaResponse = hold();
  const addAlpha = toggleFavorite(alpha);
  await toggleFavorite(beta);
  await loadFavorites();
  assert.deepEqual(getFavorites(), [alpha, beta]);
  alphaResponse(new Error('HTTP 500'));
  await addAlpha;
  assert.deepEqual(getFavorites(), [alpha, beta]);
  await toggleFavorite(gamma);
  assert.deepEqual(saved, [alpha, beta, gamma]);

  const removeResponse = hold();
  const remove = toggleFavorite(beta);
  assert.deepEqual(getFavorites(), [alpha, gamma]);
  removeResponse(new Error('HTTP 500'));
  await remove;
  assert.deepEqual(getFavorites(), [alpha, beta, gamma]);
});
