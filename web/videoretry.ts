// When the live view's video connection drops or never starts: what to do on each connection state and when to start
// again. No React, DOM or WebRTC here, so a plain test can drive it (web/videoretry.test.ts); Browser.tsx startVideo
// does the actual connection work.
import { retryDelay } from './mediaretry.ts';

/** A video start that does not show within this time failed (no offer came, or no picture). */
export const VIDEO_START_MS = 30_000;

/** What to do when the connection reaches `state`: show the video at its next picture (connected), show the JPEG
 *  pictures and wait, since it often heals by itself (disconnected, closed), or close it and start again (failed). */
export type VideoStep = 'show' | 'pictures' | 'restart' | 'none';

export function videoStep(state: string): VideoStep {
  if (state === 'connected') return 'show';
  if (state === 'failed') return 'restart';
  if (state === 'disconnected' || state === 'closed') return 'pictures';
  return 'none';
}

export type VideoTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const real: VideoTimers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };

/** The video's one timer and its count of starts since it last showed. It never showed (a network without a way for
 *  it): no new start, pictures only. */
export function videoRetry(timers: VideoTimers = real) {
  let timer: unknown;
  let tries = Infinity;
  const clear = () => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  };
  /** The next start after a growing wait, if the video showed before and `open()` still holds then. */
  const later = (restart: () => void, open: () => boolean) => {
    clear();
    const wait = retryDelay(tries);
    if (wait === null) return;
    timer = timers.setTimeout(() => {
      if (!open()) return;
      tries++;
      restart();
    }, wait);
  };
  return {
    /** A start was sent: if nothing shows within VIDEO_START_MS it counts as failed. */
    started(restart: () => void, open: () => boolean) {
      clear();
      timer = timers.setTimeout(() => later(restart, open), VIDEO_START_MS);
    },
    /** The connection failed: start again after the next wait. */
    failed: later,
    /** A picture of the video is there: the waits begin again. */
    shown() {
      clear();
      tries = 0;
    },
    /** Parked, Fit, rtc-end or socket closed: no start under way and none to come. */
    stop: clear,
  };
}
