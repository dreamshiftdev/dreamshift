// Loading a task's chat (#1322): what a failed load reports, and which chats load again after a reconnect.

/** The line for the client error log (web/errors.ts) when a chat did not load. */
export function chatLoadError(taskId: string, message: string): string {
  return `Chat ${taskId} did not load: ${message}`;
}

/**
 * The chats to load again when the connection is back: the loaded ones (events may have come while offline), the
 * open one and the ones whose load failed (they have no events yet, so they are not among the loaded). Each once.
 */
export function reloadOnReconnect(loaded: string[], open: string | null | undefined, failed: string[]): string[] {
  return [...new Set([...(open ? [open] : []), ...loaded, ...failed])];
}

/**
 * The open task's chat to load (App.tsx: ahead, and again at a connect), only while the task list has the task. The
 * open task is saved for the next start, and it can be gone by then (deleted on another device): its load only
 * answers "No such task", six tries each time and again on later changes of the task list, with a false "did not
 * load" line in the error log and in the bug reports. A task the list does not have shows no chat anyway.
 */
export function openChatToLoad(open: string | null | undefined, inList: (id: string) => boolean): string | null {
  return open && inList(open) ? open : null;
}

/** Whether chat version `a` (store.ts eventsVersion: `<process>.<rev>`) is newer than `b`. Versions of another process
 *  (the service restarted) are never compared: the newer one is the one that came last, `a`. */
export function newerVersion(a: string | undefined, b: string | undefined): boolean {
  if (!a) return false;
  if (!b) return true;
  const [pa, ra] = a.split(".");
  const [pb, rb] = b.split(".");
  return pa !== pb || Number(ra) > Number(rb);
}

type Ev = { id: string };

/**
 * A chat with a delta (eventsSince) applied: changed events in place, new ones at the end, hidden ones out. Events that
 * did not change stay the same objects, and an empty delta gives back the same list, so the chat's row cache keeps
 * every row it can (web/chatrows.ts).
 */
export function applyDelta<E extends Ev>(list: E[], delta: { events: E[]; removed: string[] }): E[] {
  if (!delta.events.length && !delta.removed.length) return list;
  const gone = new Set(delta.removed);
  const byId = new Map(delta.events.map((e) => [e.id, e]));
  const out: E[] = [];
  for (const e of list) {
    if (gone.has(e.id)) continue;
    const next = byId.get(e.id);
    if (next) byId.delete(e.id);
    out.push(next ?? e);
  }
  for (const e of delta.events) if (byId.has(e.id)) out.push(e);
  return out;
}
