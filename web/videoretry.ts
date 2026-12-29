// When the live view's video connection drops or never starts: what to do on each connection state and when to start
// again. The one rule for every app: Browser.tsx startVideo calls it, and the phones' video page (web/livevideo.html)
// carries these exports as text, so nothing here may need a helper that is not exported, React, the DOM or WebRTC.
// After a change: node scripts/livevideo-page.mjs --write
import { retryDelay } from './mediaretry.ts';

/** A video start that does not show within this time counts as dropped (no offer came, or no picture). */
export const VIDEO_START_MS = 30_000;

/** What the connection's `state` asks for: show the video at its next picture (connected), or show the JPEG pictures
 *  and start again after the wait (failed, closed, disconnected). */
export function videoStep(state: string): 'show' | 'restart' | 'none' {
  if (state === 'connected') return 'show';
  return ['failed', 'closed', 'disconnected'].includes(state) ? 'restart' : 'none';
}

/** The video's one timer and its count of starts since it last showed. It never showed (a network without a way for
 *  it): no new start, pictures only. */
export function videoRetry() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = Infinity;
  const stop = () => clearTimeout(timer);
  const dropped = (restart: () => void) => {
    stop();
    const wait = retryDelay(tries);
    if (wait === null) return;
    timer = setTimeout(() => {
      tries++;
      restart();
    }, wait);
  };
  return {
    /** The connection dropped: a new start after the next wait. */
    dropped,
    /** A start was sent, or its connection is there (again: a short drop often heals by itself, which ends the wait
     *  for a new start). Nothing shows within VIDEO_START_MS: it counts as dropped. */
    started(restart: () => void) {
      stop();
      timer = setTimeout(() => dropped(restart), VIDEO_START_MS);
    },
    /** A picture of the video is there: the waits begin again. */
    shown() {
      stop();
      tries = 0;
    },
    /** Parked, Fit, rtc-end or socket closed: no start under way and none to come. */
    stop,
  };
}
