/** Stop gives queued messages back (#3032): a message no session read when the task stopped leaves the chat (hidden
 *  'stopped'), and the person who wrote it takes its text back into a reply box, once (giveBack, POST
 *  /api/tasks/:id/take-back). Who wrote it: the event's person, '' in a single-user Taskdesk, where requests have no
 *  person either. */
import { getTask, patchEvent, rawEvents, updateTask } from './store.ts';

/** Stop found these messages unread: each leaves the chat; then backFor follows. */
export function dropUnread(taskId: string, msgs: readonly { evIds: readonly string[] }[]) {
  const ids = new Set(msgs.flatMap((m) => m.evIds));
  for (const ev of rawEvents(taskId)) {
    if (ev.kind !== 'user' || ev.hidden || !ids.has(ev.id)) continue;
    patchEvent(taskId, ev.id, { hidden: 'stopped', queued: false, sendingNow: false });
  }
  syncBackFor(taskId);
}

/** Task.backFor from the chat, like Task.asking (store.ts syncAsking): the writers of person messages Stop took out that
 *  no device took back yet. Written only when it changes. */
export function syncBackFor(taskId: string) {
  const task = getTask(taskId);
  if (!task) return;
  const who = new Set<string>();
  for (const ev of rawEvents(taskId)) if (ev.kind === 'user' && ev.hidden === 'stopped' && ev.by === 'person' && !ev.givenBack) who.add(ev.person ?? '');
  const backFor = [...who];
  const now = task.backFor ?? [];
  if (backFor.length !== now.length || backFor.some((p, i) => p !== now[i])) updateTask(taskId, { backFor });
}
