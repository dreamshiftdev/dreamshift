// Phones wait while their person uses Taskdesk on a computer. A task that lands in Needs you shows right there (the
// list, its sound, the window coming forward), so a notification on the phone at the same moment only repeats it.
// "Uses" is the signal clipboard_set already has: a click or a key in a Taskdesk window, the desktop app (Mac, Windows,
// Linux) or a browser (`windowsOf` in clipboard.ts; a window reports at most every 15 s, web/ClipToast.tsx).
// A notification is only ever late, never lost: once the person has not used a window for DESK_IDLE and the task still
// waits, their phones get it (push.ts `startPush` looks again; what waits is kept in <data>/push-held.json, so a restart
// of the service does not drop it). Never held: an approval (the phone itself answers it) and a priority task.
// Only a task's own notification waits; to-do reminders, account notices and Face ID requests come as before.
// The person's switch: Settings › Notifications (`phoneHold` in settings.ts, off by default: nobody's notifications
// change before they turn it on).
// Pure, tested in phonehold.test.ts.
import { WINDOW_RECENT, type Seen } from './clipboard.ts';
import type { NotifyKind } from './push.ts';

/** After the last click or key in one of their windows a person counts as at the computer for this long. Not longer
 *  than WINDOW_RECENT: clipboard.ts forgets a window after that. */
export const DESK_IDLE = WINDOW_RECENT;
/** A held notification is looked at again this long after its hold ends, so a use reported a moment late counts. */
export const HOLD_SLACK = 1000;

/** How long a person's phones still wait: until DESK_IDLE after the last use of one of their windows. 0: send now. */
export function holdLeft(windows: Pick<Seen, 'at'>[], now = Date.now()): number {
  const last = Math.max(0, ...windows.map((w) => w.at));
  return Math.max(0, last + DESK_IDLE - now);
}

/** Whether a task's notification may wait at all: the person's switch, never an approval, never a priority task. */
export const mayHold = (on: boolean, kind: NotifyKind, priority: boolean): boolean => on && kind !== 'approval' && !priority;

/**
 * Who gets a task's notification now and who later. `waits`: each person whose phones have not got it yet with how
 * long they still wait (`holdLeft`, 0 when it may not wait). `again`: when to look again (0: nobody waits).
 */
export function holdPlan<P>(waits: [P, number][]): { now: P[]; later: P[]; again: number } {
  const later = waits.filter(([, ms]) => ms > 0);
  return {
    now: waits.filter(([, ms]) => !(ms > 0)).map(([p]) => p),
    later: later.map(([p]) => p),
    again: later.length ? Math.min(...later.map(([, ms]) => ms)) + HOLD_SLACK : 0,
  };
}

/** A notification that waits: the list the task came from (a due reminder says so) and whose phones still wait
 *  (null: the phones of a single-user install). */
export type Held = { from?: string; people: (string | null)[] };

/** What <data>/push-held.json holds, by task id; anything else in the file is dropped. */
export function heldOf(raw: unknown): Record<string, Held> {
  const out: Record<string, Held> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const h = v as { from?: unknown; people?: unknown } | null;
    if (!h || typeof h !== 'object' || !Array.isArray(h.people)) continue;
    const people = h.people.filter((p): p is string | null => p === null || typeof p === 'string');
    if (people.length) out[id] = { ...(typeof h.from === 'string' ? { from: h.from } : {}), people };
  }
  return out;
}
