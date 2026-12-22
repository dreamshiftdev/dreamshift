// A notification that Apple, Google, the push relay or a browser's push service could not take right now goes again
// (push.ts, webpush.ts). Before, each was sent once: a chat that needed the person while the network was away for a
// moment, or while the service answered 503, stayed silent on every device. At most one notification per device and
// subject waits; a newer one takes its place, so an old text never comes after it. Kept in memory: a restart drops
// what waits. Tests: pushretry.test.ts.

/** One try. `again`: only for now (no network, too many requests, a server error); `after`: the wait it asked for (ms). */
export type Tried = { ok: boolean; again?: boolean; after?: number };

/** The waits between the tries of a notification that can be checked before each one (it still matters, its text is now's). */
export const WAITS = [5_000, 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
/** The rest (a login broke, a clip to copy) goes again only while it is surely fresh. */
export const SHORT_WAITS = WAITS.slice(0, 2);
/** A service that asks for a longer wait than this is not asked again for the same notification. */
const MAX_AFTER = 60 * 60_000;

/** Whether a push service's HTTP status passes by itself (0: no answer). */
export const passes = (status: number) => status === 0 || status === 429 || status >= 500;

const waiting = new Map<string, { timer?: NodeJS.Timeout }>();

/**
 * Sends a notification and, while the service cannot take it, sends it again after each of `waits`. `key`: the device
 * and what it is about. `send` gets whether this is a later try and returns null when nobody needs it any more.
 * Resolves with the first try, so a caller never waits for the later ones.
 */
export async function deliver(key: string, send: (later: boolean) => Promise<Tried | null>, waits = WAITS): Promise<boolean> {
  clearTimeout(waiting.get(key)?.timer);
  const mine: { timer?: NodeJS.Timeout } = {};
  waiting.set(key, mine);
  const attempt = async (n: number): Promise<boolean> => {
    let r: Tried | null = null;
    try {
      r = await send(n > 0);
    } finally {
      // A newer one about the same subject went out while this was on its way: that one counts. Else it waits, or is over.
      if (waiting.get(key) === mine) {
        const wait = Math.max(waits[n] ?? Infinity, r?.after ?? 0);
        if (r?.again && !r.ok && Number.isFinite(wait) && (r.after ?? 0) <= MAX_AFTER) {
          mine.timer = setTimeout(() => void attempt(n + 1).catch((e) => console.error(`[push] ${(e as Error).message}`)), wait);
          mine.timer.unref?.();
        } else waiting.delete(key);
      }
    }
    return !!r?.ok;
  };
  return attempt(0);
}
