// The live view's reconnect rule (videoretry.ts) with a fake clock, the same on the web, the iPhone and Android.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { RETRY_DELAYS } from './mediaretry.ts';
import { videoRetry, videoStep } from './videoretry.ts';

test('the connection drops: the next start comes after the first wait', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const retry = videoRetry();
  let starts = 0;
  retry.shown();
  if (videoStep('disconnected') === 'restart') retry.dropped(() => starts++);
  mock.timers.tick(RETRY_DELAYS[0] - 1);
  assert.equal(starts, 0);
  mock.timers.tick(1);
  assert.equal(starts, 1);
});
