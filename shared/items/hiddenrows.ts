// Stored rows the chat does not show (pure). The stored events stay as they are: the agent's transcript and the
// Markdown export still have them; only what the server sends to the apps (withItems, the live messages) leaves them
// out, so the web, the desktop app, the iPhone and Android drop them alike, in old chats too.
//
// 1. Codex's warning about the hook-trust flag Taskdesk itself sets (server/codexhooks.ts): `codex exec` prints it
//    twice at the start of every turn. It says nothing to the person.
// 2. The message Taskdesk sends the agent after a usage-limit move ("{from} ran out of quota (…). Taskdesk moved this
//    chat to {to}. Continue where you stopped.", or the automatic fallback's "{to} has room while {from} is at its
//    usage limit. Taskdesk moved this chat to {to}…"), when the activity row of that move ("Moved from {from} to {to}:
//    …") comes right before it: both say the same, so the activity row alone shows.
import { noteItem } from './noteitem.ts';

type Ev = { kind?: unknown; text?: unknown; by?: unknown; act?: unknown; at?: unknown; labelKey?: unknown; labelVars?: unknown } & Record<string, unknown>;

/** Codex's own words about the flag Taskdesk sets (`--dangerously-bypass-hook-trust`), with or without backticks. */
const HOOK_TRUST = /^`?--dangerously-bypass-hook-trust`? is enabled\b/;

/** A line of the engine that only echoes Taskdesk's own setup. */
export const isOwnFlagNotice = (text: unknown): boolean => typeof text === 'string' && HOOK_TRUST.test(text.trim());

/** The labels of Taskdesk's message to the agent after a move at a usage limit (shared/items/noteitem.ts SYSTEM). */
const MOVE_KEYS = new Set([
  '{from} ran out of quota ({why}). Taskdesk moved this task to {to}. Continue where you stopped.',
  '{from} is signed out ({why}). Taskdesk moved this task to {to}. Continue where you stopped.',
  '{to} has room while {from} is at its usage limit. Taskdesk moved this task to {to}. Continue where you stopped.',
]);
/** How far apart the activity row and the message may be (runner.ts writes them one after the other). */
const ECHO_MS = 60_000;

const vars = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** The `from` of Taskdesk's move message, or null when `ev` is not one. */
function moveFrom(ev: Ev): string | null {
  if (ev.kind !== 'user' || ev.by !== 'system') return null;
  let key = typeof ev.labelKey === 'string' ? ev.labelKey : undefined;
  let v = vars(ev.labelVars);
  if (!key && typeof ev.text === 'string') {
    const n = noteItem({ kind: 'user', text: ev.text, by: 'system' });
    key = n.labelKey;
    v = vars(n.labelVars);
  }
  return key && MOVE_KEYS.has(key) && typeof v.from === 'string' ? v.from : null;
}

/** The `from` of a "Moved from {from} to {to}…" activity row, or null. */
function movedFrom(ev: Ev): string | null {
  if (ev.kind !== 'activity' || ev.act !== 'provider') return null;
  const v = vars(ev.labelVars);
  if (typeof v.from === 'string') return v.from;
  const m = typeof ev.text === 'string' ? /^Moved from (.+?) to /.exec(ev.text) : null;
  return m ? m[1] : null;
}

/** Whether the row `ev`, with `prev` the event stored right before it, is one the chat leaves out. */
export function hiddenRow(ev: Ev, prev?: Ev | null): boolean {
  if ((ev.kind === 'status' || ev.kind === 'error') && isOwnFlagNotice(ev.text)) return true;
  const from = moveFrom(ev);
  if (!from || !prev) return false;
  const near = typeof ev.at === 'number' && typeof prev.at === 'number' ? Math.abs(ev.at - prev.at) <= ECHO_MS : true;
  return near && movedFrom(prev) === from;
}

/** The list without the rows the chat leaves out (the same list when it has none). */
export function shownRows<E extends object>(list: E[]): E[] {
  let out: E[] | null = null;
  for (let i = 0; i < list.length; i++) {
    if (hiddenRow(list[i] as Ev, i > 0 ? (list[i - 1] as Ev) : null)) {
      out ??= list.slice(0, i);
    } else if (out) out.push(list[i]);
  }
  return out ?? list;
}
