import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Ctx } from './ctx.ts';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-eventspage-'));
process.env.TASKDESK_DATA = data;
after(() => fs.rmSync(data, { recursive: true, force: true }));

// eventspage.ts is pure/zero-I/O; keep store/route imports dynamic below so TASKDESK_DATA takes effect first.
import { EVENTS_DEFAULT_LIMIT, EVENTS_MAX_LIMIT, eventsCacheKey, paginateEvents, parseEventsQuery, useSharedEventsCache } from './eventspage.ts';

const ev = (i: number) => ({ id: `ev-${i}`, at: 1000 + i, kind: 'assistant' as const, text: `msg ${i}` });
const many = (n: number) => Array.from({ length: n }, (_, i) => ev(i));
const makePerson = (id: string, name: string, admin: boolean) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name, email: `${id}@example.com` },
  gateway: { port: 7400 },
  accountOrder: [],
  allowAgentWake: 'no',
});

describe('eventspage (pure)', { timeout: 10_000 }, () => {
  test('parseEventsQuery: no pagination params stays legacy (paged: false)', () => {
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events')), { paged: false });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?foo=bar')), { paged: false });
  });

  test('parseEventsQuery: clamps limits and rejects before + after together', () => {
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=25')), { paged: true, limit: 25 });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=0')), { paged: true, limit: EVENTS_DEFAULT_LIMIT });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=-5')), { paged: true, limit: EVENTS_DEFAULT_LIMIT });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=abc')), { paged: true, limit: EVENTS_DEFAULT_LIMIT });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=9999')), { paged: true, limit: EVENTS_MAX_LIMIT });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?limit=2.9')), { paged: true, limit: 2 });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?before=ev-5&limit=10')), { paged: true, limit: 10, before: 'ev-5' });
    assert.deepEqual(parseEventsQuery(new URL('http://x/api/tasks/t1/events?after=ev-5')), { paged: true, after: 'ev-5' });
    const bad = parseEventsQuery(new URL('http://x/api/tasks/t1/events?before=ev-1&after=ev-2'));
    assert.ok('error' in bad);
  });

  test('eventsCacheKey: separates scope, taskId, and normalized query parameters without delimiter collisions', () => {
    const kWebLegacy = eventsCacheKey('web', 't1', { paged: false });
    const kPhoneLegacy = eventsCacheKey('phone', 't1', { paged: false });
    const kWebPaged = eventsCacheKey('web', 't1', { paged: true, limit: 50 });
    assert.notEqual(kWebLegacy, kPhoneLegacy);
    assert.notEqual(kWebLegacy, kWebPaged);
    assert.equal(kWebPaged, eventsCacheKey('web', 't1', { paged: true, limit: 50 }));
    assert.notEqual(
      eventsCacheKey('web', 't1', { paged: true, limit: 10, before: '|ev-1' }),
      eventsCacheKey('web', 't1', { paged: true, limit: 10, after: 'ev-1|' }),
    );
    assert.equal(useSharedEventsCache({ paged: false }), false);
    assert.equal(useSharedEventsCache({ paged: true, limit: EVENTS_DEFAULT_LIMIT }), true);
    assert.equal(useSharedEventsCache({ paged: true, limit: 25 }), false);
    assert.equal(useSharedEventsCache({ paged: true, before: 'ev-1', limit: EVENTS_DEFAULT_LIMIT }), false);
    assert.equal(useSharedEventsCache({ paged: true, after: 'ev-1' }), false);
  });

  test('paginateEvents: tail load and full backward walk reconstruct all events with zero gaps or duplicates', () => {
    const all = many(10);
    const tail = paginateEvents(all, { limit: 3 }, 4);
    assert.deepEqual(tail.events.map((e) => e.id), ['ev-7', 'ev-8', 'ev-9']);
    assert.equal(tail.hasMore, true);
    assert.equal(tail.nextBefore, 'ev-7');
    assert.equal(tail.lastEventId, 'ev-9');
    assert.equal(tail.total, 10);
    assert.equal(tail.patches, 4);
    assert.equal(tail.reset, undefined);

    const seen: string[] = [...tail.events.map((e) => e.id)];
    let cursor: string | null = tail.nextBefore;
    for (let step = 0; cursor && step < 50; step++) {
      const page: ReturnType<typeof paginateEvents<ReturnType<typeof ev>>> = paginateEvents(all, { before: cursor, limit: 3 }, 4);
      seen.unshift(...page.events.map((e) => e.id));
      if (!page.hasMore) {
        assert.equal(page.nextBefore, null);
        cursor = null;
        break;
      }
      assert.ok(page.nextBefore);
      cursor = page.nextBefore;
    }
    assert.equal(cursor, null, 'backward pagination walk must terminate');
    assert.deepEqual(seen, all.map((e) => e.id));

    // Requesting before the very first event returns an empty page without reset.
    const atStart = paginateEvents(all, { before: 'ev-0', limit: 3 });
    assert.deepEqual(atStart, { events: [], hasMore: false, nextBefore: null, nextAfter: null, lastEventId: 'ev-9', total: 10, patches: 0 });
  });

  test('paginateEvents: empty list', () => {
    const empty = paginateEvents([], { limit: 50 });
    assert.deepEqual(empty, { events: [], hasMore: false, nextBefore: null, nextAfter: null, lastEventId: null, total: 0, patches: 0 });

    const missingOnEmpty = paginateEvents([], { after: 'ev-gone', limit: 50 });
    assert.deepEqual(missingOnEmpty, { events: [], hasMore: false, nextBefore: null, nextAfter: null, lastEventId: null, total: 0, patches: 0, reset: true });
  });

  test('paginateEvents: forward delta catch-up (?after) with and without explicit limit', () => {
    const all = many(10);
    const mid = paginateEvents(all, { after: 'ev-6' }, 2);
    assert.deepEqual(mid.events.map((e) => e.id), ['ev-7', 'ev-8', 'ev-9']);
    assert.equal(mid.hasMore, false);
    assert.equal(mid.nextBefore, null);
    assert.equal(mid.nextAfter, null);
    assert.equal(mid.lastEventId, 'ev-9');
    assert.equal(mid.total, 10);
    assert.equal(mid.patches, 2);

    const caughtUp = paginateEvents(all, { after: 'ev-9' });
    assert.deepEqual(caughtUp.events, []);
    assert.equal(caughtUp.hasMore, false);
    assert.equal(caughtUp.nextAfter, null);

    // Explicit limit caps delta and returns nextAfter so the caller can walk forward cleanly.
    const walked: string[] = [];
    let afterId: string | null = 'ev-4';
    for (let step = 0; afterId && step < 50; step++) {
      const page: ReturnType<typeof paginateEvents<ReturnType<typeof ev>>> = paginateEvents(all, { after: afterId, limit: 2 });
      walked.push(...page.events.map((e) => e.id));
      if (!page.hasMore) {
        assert.equal(page.nextAfter, null);
        afterId = null;
        break;
      }
      assert.equal(page.nextAfter, page.events[page.events.length - 1].id);
      afterId = page.nextAfter;
    }
    assert.equal(afterId, null, 'forward delta walk must terminate');
    assert.deepEqual(walked, ['ev-5', 'ev-6', 'ev-7', 'ev-8', 'ev-9']);

    // Without explicit limit, caps at EVENTS_MAX_LIMIT and sets hasMore + nextAfter when more remain.
    const huge = many(EVENTS_MAX_LIMIT + 15);
    const capped = paginateEvents(huge, { after: 'ev-0' });
    assert.equal(capped.events.length, EVENTS_MAX_LIMIT);
    assert.equal(capped.hasMore, true);
    assert.equal(capped.events[0].id, 'ev-1');
    assert.equal(capped.nextAfter, `ev-${EVENTS_MAX_LIMIT}`);
  });

  test('paginateEvents: unknown or hidden (rewound) cursor falls back to tail with reset: true', () => {
    const all = many(10);
    const missBefore = paginateEvents(all, { before: 'ev-rewound', limit: 3 }, 7);
    assert.equal(missBefore.reset, true);
    assert.deepEqual(missBefore.events.map((e) => e.id), ['ev-7', 'ev-8', 'ev-9']);
    assert.equal(missBefore.hasMore, true);
    assert.equal(missBefore.nextBefore, 'ev-7');
    assert.equal(missBefore.patches, 7);

    const missAfter = paginateEvents(all, { after: 'ev-rewound', limit: 4 }, 7);
    assert.equal(missAfter.reset, true);
    assert.deepEqual(missAfter.events.map((e) => e.id), ['ev-6', 'ev-7', 'ev-8', 'ev-9']);
    assert.equal(missAfter.hasMore, true);
    assert.equal(missAfter.nextBefore, 'ev-6');
  });
});

describe('eventspage (HTTP + mobile routes)', { timeout: 20_000 }, () => {
  test('web route: legacy array + ETag 304, paged/delta + ETag invalidation on addEvent, copyEvents, patchEvent, rewind, and WhatsApp authz', { timeout: 10_000 }, async () => {
    const { Router } = await import('./routes/router.ts');
    const { register } = await import('./routes/tasks.ts');
    const { addEvent, copyEvents, createTask, eventsRev, patchEvent } = await import('./store.ts');
    const { reloadPeople } = await import('./people.ts');
    const { LOCAL_CTX } = await import('./ctx.ts');

    const router = new Router();
    register(router);
    let activeCtx: Ctx = LOCAL_CTX;
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      void router.handle(activeCtx, req, res, url);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;

    const get = (p: string, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}${p}`, { headers });

    try {
      const t = createTask({ prompt: 'events test', cwd: data, model: 'm' });
      const e1 = addEvent(t.id, { kind: 'assistant', text: 'one' });
      const e2 = addEvent(t.id, { kind: 'assistant', text: 'two' });
      const e3 = addEvent(t.id, { kind: 'assistant', text: 'three' });

      // 1. Legacy unpaged request returns raw array + ETag -> 304 on repeat.
      const legacy = await get(`/api/tasks/${t.id}/events`);
      assert.equal(legacy.status, 200);
      const legacyEtag = legacy.headers.get('etag');
      assert.ok(legacyEtag);
      const legacyBody = (await legacy.json()) as { id: string }[];
      assert.ok(Array.isArray(legacyBody));
      assert.deepEqual(legacyBody.map((e) => e.id), [e1.id, e2.id, e3.id]);
      assert.equal((await get(`/api/tasks/${t.id}/events`, { 'if-none-match': legacyEtag })).status, 304);

      // 2. Paged tail request returns envelope + ETag -> 304 on repeat.
      const tailRes = await get(`/api/tasks/${t.id}/events?limit=2`);
      assert.equal(tailRes.status, 200);
      const tailEtag = tailRes.headers.get('etag');
      assert.ok(tailEtag);
      const tail = (await tailRes.json()) as { events: { id: string }[]; hasMore: boolean; nextBefore: string | null; lastEventId: string | null; total: number; patches: number };
      assert.deepEqual(tail.events.map((e) => e.id), [e2.id, e3.id]);
      assert.equal(tail.hasMore, true);
      assert.equal(tail.nextBefore, e2.id);
      assert.equal(tail.lastEventId, e3.id);
      assert.equal(tail.total, 3);
      assert.equal(tail.patches, 0);
      assert.equal((await get(`/api/tasks/${t.id}/events?limit=2`, { 'if-none-match': tailEtag })).status, 304);

      // 3. Adding an event invalidates BOTH legacy and paged ETags; delta catch-up returns only the new event.
      const e4 = addEvent(t.id, { kind: 'assistant', text: 'four' });
      const legacyAfterAdd = await get(`/api/tasks/${t.id}/events`, { 'if-none-match': legacyEtag });
      assert.equal(legacyAfterAdd.status, 200);
      const legacyEtag2 = legacyAfterAdd.headers.get('etag')!;
      assert.notEqual(legacyEtag2, legacyEtag);
      assert.equal(((await legacyAfterAdd.json()) as { id: string }[]).length, 4);

      const tailAfterAdd = await get(`/api/tasks/${t.id}/events?limit=2`, { 'if-none-match': tailEtag });
      assert.equal(tailAfterAdd.status, 200);
      const tailEtag2 = tailAfterAdd.headers.get('etag')!;
      assert.notEqual(tailEtag2, tailEtag);
      const tail4 = (await tailAfterAdd.json()) as { events: { id: string }[]; total: number };
      assert.deepEqual(tail4.events.map((e) => e.id), [e3.id, e4.id]);
      assert.equal(tail4.total, 4);

      const deltaRes = await get(`/api/tasks/${t.id}/events?after=${e3.id}`);
      assert.equal(deltaRes.status, 200);
      const delta = (await deltaRes.json()) as { events: { id: string }[]; hasMore: boolean; nextAfter: string | null; lastEventId: string };
      assert.deepEqual(delta.events.map((e) => e.id), [e4.id]);
      assert.equal(delta.hasMore, false);
      assert.equal(delta.nextAfter, null);
      assert.equal(delta.lastEventId, e4.id);

      // Backward pagination (?before) over HTTP returns older events and supports 304.
      const beforeRes = await get(`/api/tasks/${t.id}/events?before=${e3.id}&limit=2`);
      assert.equal(beforeRes.status, 200);
      const beforeEtag = beforeRes.headers.get('etag')!;
      assert.deepEqual(((await beforeRes.json()) as { events: { id: string }[] }).events.map((e) => e.id), [e1.id, e2.id]);
      assert.equal((await get(`/api/tasks/${t.id}/events?before=${e3.id}&limit=2`, { 'if-none-match': beforeEtag })).status, 304);

      // Forking (copyEvents) bumps eventsRev so a previously cached empty legacy response invalidates immediately.
      const forked = createTask({ prompt: 'forked', cwd: data, model: 'm' });
      const emptyFork = await get(`/api/tasks/${forked.id}/events`);
      assert.equal(emptyFork.status, 200);
      const emptyForkEtag = emptyFork.headers.get('etag')!;
      const revBeforeCopy = eventsRev(forked.id);
      copyEvents(t.id, forked.id, e3.id);
      assert.ok(eventsRev(forked.id) > revBeforeCopy);
      const afterCopy = await get(`/api/tasks/${forked.id}/events`, { 'if-none-match': emptyForkEtag });
      assert.equal(afterCopy.status, 200);
      assert.equal(((await afterCopy.json()) as { id: string }[]).length, 2);

      // 4. Non-hide in-place patch invalidates already-cached legacy and paged ETags and bumps patches.
      patchEvent(t.id, e3.id, { text: 'three-edited' });
      const legacyAfterPatch = await get(`/api/tasks/${t.id}/events`, { 'if-none-match': legacyEtag2 });
      assert.equal(legacyAfterPatch.status, 200);
      const legacyEtag3 = legacyAfterPatch.headers.get('etag')!;
      assert.equal(((await legacyAfterPatch.json()) as { text?: string }[])[2].text, 'three-edited');

      const tailAfterPatch = await get(`/api/tasks/${t.id}/events?limit=2`, { 'if-none-match': tailEtag2 });
      assert.equal(tailAfterPatch.status, 200);
      const tailEtag3 = tailAfterPatch.headers.get('etag')!;
      const tailPatched = (await tailAfterPatch.json()) as { events: { text?: string }[]; patches: number };
      assert.equal(tailPatched.patches, 1);
      assert.equal(tailPatched.events[0].text, 'three-edited');

      // 5. Hiding an event (rewind) invalidates cached ETags AND triggers reset: true for the hidden cursor.
      patchEvent(t.id, e4.id, { hidden: true });
      const legacyAfterRewind = await get(`/api/tasks/${t.id}/events`, { 'if-none-match': legacyEtag3 });
      assert.equal(legacyAfterRewind.status, 200);
      assert.equal(((await legacyAfterRewind.json()) as { id: string }[]).length, 3);

      const tailAfterRewind = await get(`/api/tasks/${t.id}/events?limit=2`, { 'if-none-match': tailEtag3 });
      assert.equal(tailAfterRewind.status, 200);
      assert.equal(((await tailAfterRewind.json()) as { patches: number }).patches, 2);

      const resetRes = await get(`/api/tasks/${t.id}/events?after=${e4.id}&limit=2`);
      assert.equal(resetRes.status, 200);
      const resetPage = (await resetRes.json()) as { events: { id: string }[]; reset?: true; patches: number; total: number };
      assert.equal(resetPage.reset, true);
      assert.equal(resetPage.patches, 2);
      assert.equal(resetPage.total, 3);
      assert.deepEqual(resetPage.events.map((e) => e.id), [e2.id, e3.id]);

      // 6. Combining before + after returns 400.
      const bad = await get(`/api/tasks/${t.id}/events?before=${e2.id}&after=${e3.id}`);
      assert.equal(bad.status, 400);

      // 7. Web multiplayer authz: non-owner cannot read another person's WhatsApp task (even with query params).
      fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [makePerson('ann', 'Ann', true), makePerson('bob', 'Bob', false)] }));
      reloadPeople();
      const wa = createTask({ prompt: 'ann private wa', cwd: data, model: 'm', owner: 'ann', channel: 'whatsapp' });
      addEvent(wa.id, { kind: 'assistant', text: 'ann-wa-secret' });

      // Seed cache as Ann first, then verify Bob is refused before cache/query parsing.
      activeCtx = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
      assert.equal((await get(`/api/tasks/${wa.id}/events?limit=5`)).status, 200);
      activeCtx = { person: 'bob', actor: { kind: 'person', person: 'bob' } };
      const bobWa = await get(`/api/tasks/${wa.id}/events?limit=5`);
      assert.equal(bobWa.status, 403);
      assert.ok(!(await bobWa.text()).includes('ann-wa-secret'));
      assert.equal((await get(`/api/tasks/${wa.id}/events?before=a&after=b`)).status, 403);
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  test('mobile route: slimmed paged/delta/reset events, ETag 304, and 404 for unauthorized WhatsApp task', { timeout: 10_000 }, async () => {
    const { mobileHandler, mobileTokenFor } = await import('./mobile.ts');
    const { reloadPeople } = await import('./people.ts');
    const { addEvent, createTask } = await import('./store.ts');

    fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [makePerson('ann', 'Ann', true), makePerson('bob', 'Bob', false)] }));
    reloadPeople();

    const handler = mobileHandler(async () => false, async () => null);
    const srv = http.createServer(handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;

    const getAs = (who: 'ann' | 'bob', p: string, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}${p}`, { headers: { authorization: `Bearer ${mobileTokenFor(who)}`, ...headers } });

    try {
      const shared = createTask({ prompt: 'shared', cwd: data, model: 'm', owner: 'ann' });
      const wa = createTask({ prompt: 'private whatsapp', cwd: data, model: 'm', owner: 'ann', channel: 'whatsapp' });
      const t1 = addEvent(shared.id, { kind: 'tool', name: 'Bash', summary: 'ls', input: 'HUGE_INPUT_PAYLOAD', result: 'HUGE_RESULT_PAYLOAD' });
      const t2 = addEvent(shared.id, { kind: 'assistant', text: 'done' });
      addEvent(wa.id, { kind: 'assistant', text: 'secret' });

      // Legacy unpaged mobile returns slimmed array + ETag -> 304.
      const leg = await getAs('bob', `/api/tasks/${shared.id}/events`);
      assert.equal(leg.status, 200);
      const legEtag = leg.headers.get('etag');
      assert.ok(legEtag);
      const legEvents = (await leg.json()) as Record<string, unknown>[];
      assert.equal(legEvents.length, 2);
      assert.equal('input' in legEvents[0], false, 'tool input stripped by slimEvents');
      assert.equal('result' in legEvents[0], false, 'tool result stripped by slimEvents');
      assert.equal((await getAs('bob', `/api/tasks/${shared.id}/events`, { 'if-none-match': legEtag })).status, 304);

      // Paged mobile returns envelope with slimmed slice + ETag -> 304.
      const paged = await getAs('bob', `/api/tasks/${shared.id}/events?limit=1`);
      assert.equal(paged.status, 200);
      const pagedEtag = paged.headers.get('etag');
      assert.ok(pagedEtag);
      const page = (await paged.json()) as { events: { id: string }[]; hasMore: boolean; nextBefore: string | null; total: number };
      assert.deepEqual(page.events.map((e) => e.id), [t2.id]);
      assert.equal(page.hasMore, true);
      assert.equal(page.nextBefore, t2.id);
      assert.equal(page.total, 2);
      assert.equal((await getAs('bob', `/api/tasks/${shared.id}/events?limit=1`, { 'if-none-match': pagedEtag })).status, 304);

      // Backward page returns slimmed tool event.
      const prev = await getAs('bob', `/api/tasks/${shared.id}/events?before=${t2.id}&limit=1`);
      assert.equal(prev.status, 200);
      const prevBody = (await prev.json()) as { events: Record<string, unknown>[]; hasMore: boolean };
      assert.equal(prevBody.events.length, 1);
      assert.equal(prevBody.events[0].id, t1.id);
      assert.equal('input' in prevBody.events[0], false);
      assert.equal(prevBody.hasMore, false);

      // Forward delta (?after) returns slimmed newly appended tool event and supports 304; unknown cursor triggers reset: true.
      const t3 = addEvent(shared.id, { kind: 'tool', name: 'Read', summary: 'read', input: 'SECRET_BIG_IN', result: 'SECRET_BIG_OUT' });
      const mobDelta = await getAs('bob', `/api/tasks/${shared.id}/events?after=${t2.id}`);
      assert.equal(mobDelta.status, 200);
      const mobDeltaEtag = mobDelta.headers.get('etag')!;
      const mobDeltaBody = (await mobDelta.json()) as { events: Record<string, unknown>[]; hasMore: boolean; nextAfter: string | null };
      assert.equal(mobDeltaBody.events.length, 1);
      assert.equal(mobDeltaBody.events[0].id, t3.id);
      assert.equal('input' in mobDeltaBody.events[0], false);
      assert.equal(mobDeltaBody.hasMore, false);
      assert.equal(mobDeltaBody.nextAfter, null);
      assert.equal((await getAs('bob', `/api/tasks/${shared.id}/events?after=${t2.id}`, { 'if-none-match': mobDeltaEtag })).status, 304);

      const mobReset = await getAs('bob', `/api/tasks/${shared.id}/events?after=missing-id&limit=1`);
      assert.equal(mobReset.status, 200);
      const mobResetBody = (await mobReset.json()) as { events: { id: string }[]; reset?: true };
      assert.equal(mobResetBody.reset, true);
      assert.deepEqual(mobResetBody.events.map((e) => e.id), [t3.id]);

      // Invalid combo returns 400 for authorized task, but 404 for unauthorized WhatsApp task.
      assert.equal((await getAs('bob', `/api/tasks/${shared.id}/events?before=${t1.id}&after=${t2.id}`)).status, 400);
      assert.equal((await getAs('bob', `/api/tasks/${wa.id}/events?limit=5`)).status, 404);
      assert.equal((await getAs('bob', `/api/tasks/${wa.id}/events?before=a&after=b`)).status, 404);
      assert.equal((await getAs('ann', `/api/tasks/${wa.id}/events?limit=5`)).status, 200);
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});
