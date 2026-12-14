// The end of a chat for loading it ahead (App.tsx prefetch): a task not open yet needs only its last events and its
// cards, not a long history (the server builds it: store.ts eventsPage). The open task loads in full. Pure; shared
// with the server (routes/tasks.ts); tested in chattail.test.ts.

/** How many of the last events a chat loaded ahead keeps. */
export const CHAT_TAIL = 60;

/** A page's `limit` (or the older `tail`) parameter: a whole number from 1 to 1000, else none (the whole chat). */
export function tailParam(v: string | null): number | undefined {
  const n = v ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 1000 ? n : undefined;
}
