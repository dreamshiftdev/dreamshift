import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { parseBriefTitle } from './firsttitle.ts';
import { nowOf } from './now.ts';
import { createWebhook, parseWebhookPayload } from './webhooks.ts';
import { ARCHIVED_TEXT, archivePage, matches, parseCursor, slimTask } from './tasklist.ts';
import { CACHED_BODY_MS, jsonCached, jsonCachedBy } from './routes/router.ts';

const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, prompt: 'p', cwd: '/w', status: 'input' as const, updatedAt: 1, createdAt: 1, ...extra });

test('slimTask: leaves out the session details, keeps the rest', () => {
  const t = task('a', { commands: [{ name: 'x' }], mcp: { rule: null }, subagents: [{}], relay: {}, notes: ['n'], workflow: { jobs: [] }, openTodos: [] });
  const s = slimTask(t) as Record<string, unknown>;
  for (const k of ['commands', 'mcp', 'subagents', 'relay', 'notes']) assert.equal(k in s, false, k);
  assert.deepEqual(s.workflow, { jobs: [] });
  assert.equal(s.title, 'Task a');
  assert.ok('commands' in t, 'the stored task is not changed');
});

test('slimTask: an archived task keeps only the start of a long prompt and brief, an open one all of it', () => {
  const long = 'x'.repeat(ARCHIVED_TEXT * 3);
  assert.equal((slimTask(task('a', { status: 'archived', prompt: long, brief: long })).prompt as string).length, ARCHIVED_TEXT);
  assert.equal((slimTask(task('a', { status: 'archived', prompt: long, brief: long })) as unknown as { brief: string }).brief.length, ARCHIVED_TEXT);
  assert.equal(slimTask(task('a', { prompt: long })).prompt.length, long.length);
});

test('a text cut for the list never ends in half an emoji (the iPhone refuses the whole list)', () => {
  const at = (max: number) => `${'a'.repeat(max - 1)}😀 and more`;
  const old = slimTask(task('a', { status: 'archived', prompt: at(600), brief: at(600) })) as { prompt: string; brief?: string };
  const hook = parseWebhookPayload(JSON.stringify({ text: 'x', title: at(120), source: at(80) }));
  const bash = (input: unknown) => nowOf(null, { id: 'x', at: 0, kind: 'tool', name: 'Bash', summary: '', input: JSON.stringify(input) })?.text;
  const cuts: [string, string | undefined, string][] = [
    ['archived prompt', old.prompt, 'a'.repeat(599)],
    ['archived brief', old.brief, 'a'.repeat(599)],
    ['webhook title', hook.ok ? hook.payload.title : '', 'a'.repeat(119)],
    ['webhook source', hook.ok ? hook.payload.source : '', 'a'.repeat(79)],
    ['webhook name', createWebhook(null, { name: at(80) }).webhook.name, 'a'.repeat(79)],
    ['summary', parseBriefTitle(at(300)).brief, 'a'.repeat(299)],
    ['plan step', nowOf([{ id: '1', content: at(120), status: 'in_progress' }], null)?.text, 'a'.repeat(119)],
    ['last step', bash({ description: at(120) }), 'a'.repeat(119)],
    ['command', bash({ command: at(60) }), `Running ${'a'.repeat(59)}`],
  ];
  for (const [what, text, want] of cuts) assert.equal(text, want, what);
  // With and without a letter before the emoji: one of the two has an emoji across the cut.
  for (const lead of ['', 'a']) {
    const event = parseWebhookPayload(JSON.stringify({ action: lead + '😀'.repeat(100), body: lead + '😀'.repeat(20_000) }), 'application/json', { sender: 'GitHub', event: 'push' });
    assert.ok(event.ok && event.payload.text.endsWith('(cut: the payload was longer)'));
    assert.doesNotMatch(JSON.stringify(event.payload), /\\ud83d/, 'GitHub delivery');
  }
});

test('archivePage: newest archived first, pages by a cursor without gaps or repeats', () => {
  const list = [
    task('a1', { status: 'archived', archivedAt: 100 }),
    task('a2', { status: 'archived', archivedAt: 300 }),
    task('a3', { status: 'archived', archivedAt: 300 }),
    task('a4', { status: 'archived', updatedAt: 200 }),
    task('o1', { archivedAt: 999 }),
  ];
  const p1 = archivePage(list, { limit: 2 });
  assert.deepEqual(p1.tasks.map((t) => t.id), ['a3', 'a2']);
  assert.equal(p1.next, '300_a2');
  const p2 = archivePage(list, { before: p1.next, limit: 2 });
  assert.deepEqual(p2.tasks.map((t) => t.id), ['a4', 'a1']);
  assert.equal(p2.next, null);
  // A task archived after the first page went out does not move the second page.
  const later = [...list, task('a5', { status: 'archived', archivedAt: 500 })];
  assert.deepEqual(archivePage(later, { before: p1.next, limit: 2 }).tasks.map((t) => t.id), ['a4', 'a1']);
});

test('archivePage: limits and search', () => {
  const list = Array.from({ length: 300 }, (_, i) => task(`t${i}`, { status: 'archived', archivedAt: i, title: i === 7 ? 'Fix the Login page' : 'Other' }));
  assert.equal(archivePage(list, {}).tasks.length, 50);
  assert.equal(archivePage(list, { limit: 9999 }).tasks.length, 200);
  assert.equal(archivePage(list, { limit: -3 }).tasks.length, 50);
  assert.deepEqual(archivePage(list, { q: 'login fix' }).tasks.map((t) => t.id), ['t7']);
  assert.equal(archivePage(list, { q: 'login nothing' }).tasks.length, 0);
  assert.equal(matches(task('ab12', { title: 'X' }), 'AB12'), true);
});

test('parseCursor: only its own shape', () => {
  assert.deepEqual(parseCursor('12_ab'), { time: 12, id: 'ab' });
  assert.equal(parseCursor('x_ab'), null);
  assert.equal(parseCursor(null), null);
  assert.equal(parseCursor('1_../x'), null);
});

test('jsonCached: gzip when accepted, an ETag, and 304 for an unchanged body', async () => {
  const body = Array.from({ length: 200 }, (_, i) => task(`t${i}`));
  const srv = http.createServer((req, res) => void jsonCached(req, res, body));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const get = (headers: Record<string, string>) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
  try {
    const first = await get({ 'accept-encoding': 'gzip' });
    assert.equal(first.status, 200);
    assert.equal(first.headers['content-encoding'], 'gzip');
    assert.equal(first.headers['cache-control'], 'private, no-cache');
    assert.deepEqual(JSON.parse(zlib.gunzipSync(first.body).toString()), body);
    const etag = String(first.headers.etag);
    assert.match(etag, /^W\/".+"$/);
    const again = await get({ 'if-none-match': etag });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
    const plain = await get({ 'if-none-match': 'W/"other"' });
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(JSON.parse(plain.body.toString()).length, 200);
  } finally {
    srv.close();
  }
});

test('inActiveList: open tasks, and archived ones still shown outside the Archive', async () => {
  const { inActiveList, listOf, RECENT_ARCHIVE } = await import('./tasklist.ts');
  const now = 10 * RECENT_ARCHIVE;
  const old = { status: 'archived' as const, archivedAt: 1, updatedAt: 1 };
  assert.equal(inActiveList({ status: 'input', updatedAt: 1 }, now), true);
  assert.equal(inActiveList(old, now), false);
  assert.equal(inActiveList({ ...old, archivedAt: now - 1000 }, now), true, 'archived in the last day');
  assert.equal(inActiveList({ ...old, workflow: { jobs: [{}] } } as never, now), true, 'a workflow runs on');
  assert.equal(inActiveList({ ...old, workflow: { jobs: [] } } as never, now), false);
  assert.equal(inActiveList({ ...old, openTodos: [{ i: 0, text: 'x' }] } as never, now), true, 'open to-dos');
  assert.equal(inActiveList({ ...old, bot: {} } as never, now), true, 'a Bot');
  const all = [{ id: 'a', status: 'input' as const, updatedAt: 1 }, { id: 'b', ...old }];
  assert.deepEqual(listOf(all, new URL('http://x/api/tasks?archived=none'), now).map((t) => t.id), ['a']);
  assert.deepEqual(listOf(all, new URL('http://x/api/tasks'), now).map((t) => t.id), ['a', 'b']);
});

test('jsonCachedBy: builds the body once per version (all phones share it), again after a change or CACHED_BODY_MS', async () => {
  let builds = 0;
  let version = 1;
  let now = 1_000_000;
  const make = () => {
    builds++;
    return Array.from({ length: 100 }, (_, i) => task(`t${i}-${version}`));
  };
  const srv = http.createServer((req, res) => void jsonCachedBy(req, res, 'k', version, make, now));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const get = (headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { 'accept-encoding': 'gzip', ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
  try {
    const first = await get();
    const second = await get();
    assert.equal(builds, 1);
    assert.deepEqual(second.body, first.body);
    assert.equal((await get({ 'if-none-match': String(first.headers.etag) })).status, 304);
    assert.equal(builds, 1);
    version = 2;
    const changed = await get({ 'if-none-match': String(first.headers.etag) });
    assert.equal(changed.status, 200);
    assert.equal(builds, 2);
    assert.equal(JSON.parse(zlib.gunzipSync(changed.body).toString())[0].id, 't0-2');
    now += CACHED_BODY_MS + 1;
    await get();
    assert.equal(builds, 3, 'built again after the safety time, also without a new version');
  } finally {
    srv.close();
  }
});
