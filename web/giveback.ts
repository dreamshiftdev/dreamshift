/** Stop gives queued messages back (#3032, server/giveback.ts): a message no agent read leaves the chat, and the first
 *  of its writer's devices with the task open takes the text back into the reply box. Z puts a queued message back the
 *  same way. The rule is web/giveback.cases.json, run by the web, the iPhone (GiveBack.swift) and Android (GiveBack.kt). */

/** Whether this device's person has text waiting on the task (a single-user Taskdesk has no person: ''). */
export function asksBack(backFor: readonly string[] | undefined, me: string | null): boolean {
  return !!backFor?.includes(me ?? '');
}

/** The reply box after texts come back: oldest first, a blank line between, in front of what the box holds. */
export function joinBack(texts: readonly string[], draft: string): string {
  const text = texts
    .map((t) => t.trim())
    .filter(Boolean)
    .join('\n\n');
  if (!text) return draft;
  return draft.trim() ? `${text}\n\n${draft}` : text;
}

/** A put-back on its way: the open chat of the task sets `taken`. */
export type PutBack = { taskId: string; raws: readonly string[]; taken: boolean };

/** Texts taken back (Stop, Z) go into the task's reply box: the open chat takes them with their files and quote
 *  (Chat.tsx), else the task's saved draft gets them, the files as their lines. */
export function putBack(taskId: string, raws: readonly string[]) {
  const detail: PutBack = { taskId, raws, taken: false };
  window.dispatchEvent(new CustomEvent('taskdesk:put-back', { detail }));
  if (detail.taken) return;
  try {
    const k = `draft:${taskId}`;
    localStorage.setItem(k, joinBack(raws, localStorage.getItem(k) ?? ''));
  } catch {
    // storage blocked
  }
}
