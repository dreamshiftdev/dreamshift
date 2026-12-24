import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from './api.ts';
import { newInNeedsInput, notifyTeammate } from './notify.ts';

const t = (id: string) => ({ id }) as Task;

test('only tasks that newly land in Needs input count; the first list is remembered, not announced', () => {
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b'), t('c')]).map((x) => x.id), ['c']);
  assert.deepEqual(newInNeedsInput([t('c')]), []);
  // A task that left and comes back counts again.
  assert.deepEqual(newInNeedsInput([t('c'), t('a')]).map((x) => x.id), ['a']);
});

test('a chat that lands in Needs input because it was stopped is not announced, as server push.ts shouldNotify', () => {
  const stopped = (id: string) => ({ id, pending: 'stopped' }) as Task;
  const done = (id: string) => ({ id, pending: 'done' }) as Task;
  newInNeedsInput([]);
  assert.deepEqual(newInNeedsInput([stopped('s'), done('d')]).map((x) => x.id), ['d']);
  assert.deepEqual(newInNeedsInput([done('d')]), []);
  assert.deepEqual(newInNeedsInput([done('d'), done('s')]).map((x) => x.id), ['s']);
});


test('a rejected system notification falls back to a teammate toast', (ctx) => {
  const globals = {
    Notification: class {
      static permission = 'granted';
      constructor() { throw new TypeError('Use ServiceWorkerRegistration.showNotification instead'); }
    },
    window: { isSecureContext: true },
    document: { hidden: true },
  };
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    ctx.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  assert.equal(notifyTeammate('demo', 'a'), false);
});
