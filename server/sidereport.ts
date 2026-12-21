// Side chats report back (.claude/rules/side-chats.md): when a side chat an agent opened reports done, its summary
// goes to the main chat's agent and starts its turn, so a chain of phases moves on without the person relaying it.
import { activity, refOf } from './activity.ts';
import { sideDoneNote } from './prompts.ts';
import { send } from './runner.ts';
import { getTask } from './store.ts';
import { ownerName } from './tools.ts';

/** At most this many reports from one side chat per hour: a main chat and its side chat never ping-pong for long. */
export const REPORTS_PER_HOUR = 3;
const sent = new Map<string, number[]>();

/** Hand a side chat's done report to its main chat. Returns whether it went (false: not one that reports back, the
 *  main chat is gone or archived, or the hourly cap). */
export function reportToMain(sideId: string, summary: string, now = Date.now()): boolean {
  const side = getTask(sideId);
  const main = side?.reportBack && side.sideOf ? getTask(side.sideOf) : undefined;
  if (!side || !main || main.status === 'archived' || !summary.trim()) return false;
  const recent = (sent.get(sideId) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= REPORTS_PER_HOUR) return false;
  sent.set(sideId, [...recent, now]);
  activity(main.id, 'reply', 'Message from the agent of', { ref: refOf(side.id) });
  void send(main.id, sideDoneNote(side, ownerName(main), summary), 'continue', 'system', undefined, { origin: { kind: 'agent', taskId: side.id } });
  return true;
}
