import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from './api.ts';
import { newInNeedsInput, notifyNew, notifyTeammate } from './notify.ts';

const t = (id: string) => ({ id }) as Task;

test('only tasks that newly land in Needs input count; the first list is remembered, not announced', () => {
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b'), t('c')]).map((x) => x.id), ['c']);
  assert.deepEqual(newInNeedsInput([t('c')]), []);
  // A task that left and comes back counts again.
  assert.deepEqual(newInNeedsInput([t('c'), t('a')]).map((x) => x.id), ['a']);
});

test('a rejected system notification preserves the chime and teammate toast fallback', (ctx) => {
  const globals = {
    Notification: class {
      static permission = 'granted';
      constructor() {
        // Some browsers expose permission but do not allow the page-level constructor.
        throw new TypeError('Use ServiceWorkerRegistration.showNotification instead');
      }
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
  newInNeedsInput([]);
  const task = { id: 'fresh', title: 'Review draft' } as Task;
  assert.deepEqual(notifyNew([task]), [task]);
  assert.deepEqual(notifyNew([task]), [], 'an unchanged list does not chime again');
  assert.equal(notifyTeammate('A teammate replied', task.id), false);
});
