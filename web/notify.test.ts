import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from './api.ts';
import { newInNeedsInput } from './notify.ts';

const t = (id: string) => ({ id }) as Task;

test('only tasks that newly land in Needs input count; the first list is remembered, not announced', () => {
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b')]), []);
  assert.deepEqual(newInNeedsInput([t('a'), t('b'), t('c')]).map((x) => x.id), ['c']);
  assert.deepEqual(newInNeedsInput([t('c')]), []);
  // A task that left and comes back counts again.
  assert.deepEqual(newInNeedsInput([t('c'), t('a')]).map((x) => x.id), ['a']);
});

test('a teammate notification opens its own task on click, never on arrival or in the foreground', async (t) => {
  const { notifyTeammate } = await import('./notify.ts');
  const actions: string[] = [];
  let click = () => {};
  class FakeNotification {
    static permission = 'granted';
    set onclick(fn: () => void) { click = fn; }
    close() { actions.push('close'); }
  }
  const doc = { hidden: true };
  for (const [key, value] of Object.entries({ Notification: FakeNotification, document: doc, window: { isSecureContext: true, focus: () => actions.push('focus') } })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const open = (id: string) => actions.push(id);
  assert.equal(notifyTeammate('A reply', 'task-a', open), true);
  assert.deepEqual(actions, []);
  click();
  assert.deepEqual(actions, ['focus', 'task-a', 'close']);
  doc.hidden = false;
  assert.equal(notifyTeammate('Another reply', 'task-b', open), false);
});
