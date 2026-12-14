/** Stop gives queued messages back (#3032): a message no session read when the task stopped leaves the chat (hidden
 *  'stopped'), and the person who wrote it takes its text back into a reply box, once (giveBack, POST
 *  /api/tasks/:id/take-back). Who wrote it: the event's person, '' in a single-user Taskdesk, where requests have no
 *  person either. */
import { ATTACHED_HEAD } from './firsttitle.ts';
import { getTask, patchEvent, rawEvents, updateTask, type ChatEvent } from './store.ts';
import { joinVoice, stopQueuedVoice, typedOf } from './voice.ts';

type UserEv = Extract<ChatEvent, { kind: 'user' }>;

/** Stop found these messages unread: each a person wrote leaves the chat; then backFor follows. */
export function dropUnread(taskId: string, msgs: readonly { evIds: readonly string[] }[]) {
  const ids = new Set(msgs.flatMap((m) => m.evIds));
  for (const ev of rawEvents(taskId)) {
    if (ev.kind !== 'user' || ev.hidden || !ids.has(ev.id)) continue;
    // Only a person takes a message back: a note of Taskdesk's or a message of an agent stays in the chat, no longer queued.
    if (ev.by !== 'person') patchEvent(taskId, ev.id, { queued: false, sendingNow: false });
    // A recording keeps its bubble, Stopped, with Transcribe again; dictated text with its words comes back like typed text.
    else if (ev.voice && !(ev.voice.asText && ev.voice.state === 'done')) patchEvent(taskId, ev.id, { ...stopQueuedVoice(ev.text, ev.voice), queued: false, sendingNow: false });
    else patchEvent(taskId, ev.id, { hidden: 'stopped', queued: false, sendingNow: false });
  }
  syncBackFor(taskId);
}

/** The texts of the messages Stop took out that who wrote and no device took back yet, oldest first. Marks them given;
 *  backFor follows. One synchronous step: of two devices that ask at once, only the first gets them. */
export function giveBack(taskId: string, who: string): string[] {
  const evs = rawEvents(taskId).filter((ev): ev is UserEv => ev.kind === 'user' && ev.hidden === 'stopped' && ev.by === 'person' && (ev.person ?? '') === who && !ev.givenBack);
  for (const ev of evs) patchEvent(taskId, ev.id, { givenBack: true });
  syncBackFor(taskId);
  return evs.map(backText);
}

/** A message's text for the reply box. */
function backText(ev: UserEv): string {
  if (!ev.voice?.asText) return ev.text;
  const said = ev.voice.text ?? '';
  const typed = typedOf(ev.text, said);
  const at = typed.indexOf(ATTACHED_HEAD);
  if (at < 0) return ev.text;
  // The apps keep only file lines after "Attached files" (web/imagerefs.ts splitAttachments): a transcript after the list would be lost.
  return `${joinVoice(typed.slice(0, at), said)}\n\n${typed.slice(at)}`;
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
