// The live view's video retry rule (videoretry.ts) with a fake clock: no connection, no DOM, no source reading.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { RETRY_DELAYS } from './mediaretry.ts';
import { VIDEO_START_MS, videoRetry, videoStep } from './videoretry.ts';

afterEach(() => mock.timers.reset());

function view() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const r = videoRetry();
  const sock = { open: true };
  let starts = 0;
  const open = () => sock.open;
  /** What startVideo does: send rtc-start and arm the limit of the start. */
  const start = () => {
    starts++;
    r.started(start, open);
  };
  return { r, sock, open, start, starts: () => starts, wait: (ms: number) => mock.timers.tick(ms) };
}

test('connection states map to what to do', () => {
  assert.equal(videoStep('connected'), 'show');
  assert.equal(videoStep('disconnected'), 'pictures');
  assert.equal(videoStep('closed'), 'pictures');
  assert.equal(videoStep('failed'), 'restart');
  assert.equal(videoStep('connecting'), 'none');
  assert.equal(videoStep('new'), 'none');
});

test('a short drop: pictures meanwhile, no new start, the same connection shows the video again', () => {
  const { r, start, starts, wait } = view();
  start();
  r.shown();
  assert.equal(videoStep('disconnected'), 'pictures');
  wait(10_000);
  assert.equal(starts(), 1, 'a dropped connection often comes back by itself: no new one');
  assert.equal(videoStep('connected'), 'show');
  r.shown();
  wait(600_000);
  assert.equal(starts(), 1);
});

test('a failed connection starts again after growing waits, keeps the last one, and starts over after it showed', () => {
  const { r, open, start, starts, wait } = view();
  start();
  r.shown();
  for (const ms of RETRY_DELAYS) {
    const n = starts();
    assert.equal(videoStep('failed'), 'restart');
    r.failed(start, open);
    wait(ms - 1);
    assert.equal(starts(), n, `not before ${ms} ms`);
    wait(1);
    assert.equal(starts(), n + 1, `after ${ms} ms`);
  }
  r.failed(start, open);
  wait(600_000);
  assert.equal(starts(), 1 + RETRY_DELAYS.length, 'no wait left: pictures only');
  r.shown();
  r.failed(start, open);
  wait(RETRY_DELAYS[0]);
  assert.equal(starts(), 2 + RETRY_DELAYS.length, 'after it showed the waits begin again');
});

test('a start the server never answers counts as failed after 30 s', () => {
  const { r, open, start, starts, wait } = view();
  start();
  r.shown();
  r.failed(start, open);
  wait(RETRY_DELAYS[0]);
  assert.equal(starts(), 2);
  wait(VIDEO_START_MS - 1);
  assert.equal(starts(), 2, 'not failed before 30 s');
  wait(1);
  wait(RETRY_DELAYS[1] - 1);
  assert.equal(starts(), 2, 'failed at 30 s, then the next wait');
  wait(1);
  assert.equal(starts(), 3);
});

test('no new start after stop, on a closed socket, or when the video never showed', () => {
  for (const end of ['stop', 'socket', 'never']) {
    const { r, sock, open, start, starts, wait } = view();
    start();
    if (end !== 'never') r.shown();
    r.failed(start, open);
    if (end === 'stop') r.stop();
    if (end === 'socket') sock.open = false;
    wait(600_000);
    assert.equal(starts(), 1, end);
  }
});

test('a start that never showed is not repeated even after its 30 s limit', () => {
  const { start, starts, wait } = view();
  start();
  wait(600_000);
  assert.equal(starts(), 1);
});
