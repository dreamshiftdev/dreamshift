// The Inbox's calendar pane (docs/inbox.md "Calendar"): one day's agenda from every Google account the person reads as
// an Inbox channel, read in code as the person (agendaInCode in inboxsync.ts, `readAgenda` in the kit), merged and
// labelled by account (web/inboxcalendar.ts). Read only. Each account's day is kept 5 minutes, so the pane, J/K and
// day steps do not ask Google again; `fresh` reads again.
import { agendaInCode } from './inboxsync.ts';
import { readInbox } from './inbox.ts';
import { dayRange, mergeAgenda, toEvent, type Agenda, type CalAccount, type CalEvent } from '../web/inboxcalendar.ts';
import type { InboxSource } from '../web/inbox-rules.ts';

export const AGENDA_TTL = 5 * 60_000;

type Reader = typeof agendaInCode;
type Read = ReturnType<Reader>;
let reader: Reader = agendaInCode;
const cache = new Map<string, { at: number; v: Awaited<Read> }>();
const reading = new Map<string, Read>();
/** Tests: a fake Calendar in place of the kit. */
export function setAgendaReader(r: Reader | null) {
  reader = r ?? agendaInCode;
  cache.clear();
  reading.clear();
}

/** The Google accounts of the person's Inbox: Gmail channels with a connector, one per connector. */
export function calendarSources(sources: InboxSource[]): InboxSource[] {
  const seen = new Set<string>();
  return sources.filter((s) => s.channel === 'email' && !!s.connector && !seen.has(s.connector) && (seen.add(s.connector), true));
}

export async function agendaFor(person: string | null, day: string, tz: string, { fresh = false, now = Date.now() } = {}): Promise<Agenda> {
  const range = dayRange(day, tz);
  const sources = calendarSources(readInbox(person).sources);
  const accounts: CalAccount[] = [];
  const lists: CalEvent[][] = [];
  await Promise.all(
    sources.map(async (s, i) => {
      const key = `${person ?? ''}|${s.connector}|${range[0]}|${range[1]}`;
      const hit = cache.get(key);
      const pending = fresh ? undefined : reading.get(key);
      const kept = !fresh && hit && now - hit.at < AGENDA_TTL ? hit.v : undefined;
      const v = await (pending ?? kept ?? readAccount(key, () => reader(person, s, range[0], range[1]), now));
      const name = s.label || s.account;
      accounts[i] = { source: s.id, account: name, ok: v.ok, ...(v.ok ? {} : { error: v.error ?? (v.unsupported ? 'This account has no calendar in code.' : 'Could not read the calendar') }) };
      lists[i] = (v.events ?? []).map((r) => toEvent(r, s.id, name, tz)).filter((e): e is CalEvent => !!e);
    }),
  );
  return { day, tz, accounts, events: mergeAgenda(lists, range) };
}

/** A normal request can join an in-flight read. A refresh starts a new one and owns the cache even if it finishes first. */
async function readAccount(key: string, read: () => Read, now: number) {
  const pending = read();
  reading.set(key, pending);
  try {
    const v = await pending;
    if (reading.get(key) === pending && v.ok) {
      cache.set(key, { at: now, v });
      while (cache.size > 200) cache.delete(cache.keys().next().value as string);
    }
    return v;
  } finally {
    if (reading.get(key) === pending) reading.delete(key);
  }
}
