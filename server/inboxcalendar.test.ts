// The Inbox's calendar pane on the service (routes/inbox.ts GET /api/inbox/calendar, server/inboxcalendar.ts): every
// Gmail channel's Google account, merged and labelled; the person and their own agents read it, another person reads
// only their own (none here); kept 5 minutes; nothing writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inboxcal-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { agendaFor, setAgendaReader, calendarSources } = await import('./inboxcalendar.ts');
const api = async (method: 'GET' | 'POST', p: string, body?: Record<string, unknown>, ctx = LOCAL_CTX) => (await callApi(ctx, method, p, body)) as { status: number; body: any };

test('GET /api/inbox/calendar: every Google account of the Inbox, merged, labelled; agents read it; another person sees only their own', async () => {
  await api('POST', '/api/inbox/auto', { on: false });
  const work = (await api('POST', '/api/inbox/sources', { channel: 'email', account: 'me@work.example', connector: 'google-work' })).body.source;
  const home = (await api('POST', '/api/inbox/sources', { channel: 'email', account: 'me@home.example', label: 'Home', connector: 'google-home' })).body.source;
  await api('POST', '/api/inbox/sources', { channel: 'slack', account: 'Acme', connector: 'slack-acme' });
  const asked: { person: string | null; connector?: string; from: number; to: number }[] = [];
  setAgendaReader(async (person, s, from, to) => {
    asked.push({ person, connector: s.connector, from, to });
    if (s.connector === 'google-home') return { ok: true, events: [{ id: 'h1', summary: 'Dentist', start: { dateTime: '2026-12-11T15:00:00+01:00' }, end: { dateTime: '2026-12-11T16:00:00+01:00' } }, { id: 'h0', summary: 'Holiday', start: { date: '2026-12-11' }, end: { date: '2026-12-12' } }] };
    return { ok: true, events: [{ id: 'w1', summary: 'Review', start: { dateTime: '2026-12-11T09:00:00+01:00' }, end: { dateTime: '2026-12-11T10:00:00+01:00' }, hangoutLink: 'https://meet.google.com/abc-defg-hij' }] };
  });
  const r = await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.accounts.map((a: { account: string; ok: boolean }) => [a.account, a.ok]), [['me@work.example', true], ['Home', true]]);
  assert.deepEqual(r.body.events.map((e: { title: string }) => e.title), ['Holiday', 'Review', 'Dentist']);
  assert.equal(r.body.events[1].source, work.id);
  assert.equal(r.body.events[1].join.kind, 'meet');
  assert.equal(r.body.events[2].account, 'Home');
  assert.equal(r.body.events[2].source, home.id);
  // The day in the person's zone: Berlin's midnight is 23:00 UTC the day before.
  assert.equal(new Date(asked[0].from).toISOString(), '2026-12-10T23:00:00.000Z');
  assert.equal(asked.length, 2);

  // Kept: the same day again asks nobody; fresh=1 reads again.
  await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin');
  assert.equal(asked.length, 2);
  await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin&fresh=1');
  assert.equal(asked.length, 4);

  // The person's own agent reads it too.
  const agent = await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin', undefined, { ...LOCAL_CTX, via: 'agent-task' });
  assert.equal(agent.status, 200);
  assert.equal(agent.body.events.length, 3);

  // Another person reads their own Inbox's accounts: none, so none of these events, and their calendar was never asked as this one.
  const before = asked.length;
  const bob = await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin', undefined, { person: 'bob', actor: { kind: 'person', person: 'bob' } });
  assert.equal(bob.status, 200);
  assert.deepEqual(bob.body.accounts, []);
  assert.deepEqual(bob.body.events, []);
  assert.equal(asked.length, before);
  const bobAgent = await api('GET', '/api/inbox/calendar?day=2026-12-11&tz=Europe/Berlin', undefined, { person: 'bob', actor: { kind: 'agent', taskId: 't-bob', person: 'bob' } });
  assert.deepEqual(bobAgent.body.events, []);

  // A bad day is refused; a failed account says why and the others still show.
  assert.equal((await api('GET', '/api/inbox/calendar?day=2026-13-01')).status, 400);
  setAgendaReader(async (_p, s) => (s.connector === 'google-home' ? { ok: false, error: 'signed out: sign in to the connector again' } : { ok: true, events: [] }));
  const half = await api('GET', '/api/inbox/calendar?day=2026-12-12&tz=Europe/Berlin');
  assert.deepEqual(half.body.accounts.map((a: { ok: boolean; error?: string }) => [a.ok, a.error ?? null]), [[true, null], [false, 'signed out: sign in to the connector again']]);

  // Nothing writes: no other method on the route.
  assert.equal((await api('POST', '/api/inbox/calendar', { day: '2026-12-11' })).status, 404);
  setAgendaReader(null);
});

test('calendarSources: Gmail channels with a connector, one per connector', () => {
  const s = (id: string, channel: string, connector?: string) => ({ id, channel, account: id, connector }) as never;
  assert.deepEqual(calendarSources([s('a', 'email', 'g1'), s('b', 'email', 'g1'), s('c', 'slack', 's1'), s('d', 'email'), s('e', 'email', 'g2')]).map((x: { id: string }) => x.id), ['a', 'e']);
});

test('an older same-day read cannot overwrite the refreshed account cache', async (t) => {
  t.after(() => setAgendaReader(null));
  const { body } = await api('POST', '/api/inbox/sources', { channel: 'email', account: 'agenda@example.com', connector: 'google-agenda' });
  const outcome = (summary: string) => ({ ok: true, events: [{ id: 'event', summary, start: { date: '2026-12-14' }, end: { date: '2026-12-15' } }] });
  const finish: ((v: ReturnType<typeof outcome>) => void)[] = [];
  setAgendaReader(async (_p, s) => s.id === body.source.id ? new Promise((resolve) => finish.push(resolve)) : { ok: true, events: [] });

  const first = agendaFor(null, '2026-12-14', 'UTC', { now: 1 });
  const refresh = agendaFor(null, '2026-12-14', 'UTC', { fresh: true, now: 1 });
  const joining = agendaFor(null, '2026-12-14', 'UTC', { now: 1 });
  assert.equal(finish.length, 2, 'a refresh starts another read even if the first is still running');
  finish[1](outcome('Newer'));
  assert.equal((await refresh).events[0]?.title, 'Newer');
  assert.equal((await joining).events[0]?.title, 'Newer', 'a normal load joins the newer read');
  finish[0](outcome('Older'));
  await first;

  const next = agendaFor(null, '2026-12-14', 'UTC', { now: 2 });
  assert.equal(finish.length, 2, 'the refreshed result is still cached');
  assert.equal((await next).events[0]?.title, 'Newer');
});

test('partial Calendar pages show the events and the account error without caching them', async (t) => {
  t.after(() => setAgendaReader(null));
  const { body } = await api('POST', '/api/inbox/sources', { channel: 'email', account: 'partial@example.com', connector: 'google-partial' });
  let reads = 0;
  setAgendaReader(async (_p, s) => s.id === body.source.id && reads++ === 0
    ? { ok: false, error: 'calendar page limit reached', events: [{ id: 'first-page', summary: 'From page one', start: { date: '2026-12-15' }, end: { date: '2026-12-16' } }] }
    : { ok: true, events: [] });
  const partial = await agendaFor(null, '2026-12-15', 'UTC');
  assert.equal(partial.events[0]?.title, 'From page one');
  assert.equal(partial.accounts.find((a) => a.source === body.source.id)?.error, 'calendar page limit reached');
  const retried = await agendaFor(null, '2026-12-15', 'UTC');
  assert.equal(reads, 2);
  assert.equal(retried.accounts.find((a) => a.source === body.source.id)?.ok, true);
});
