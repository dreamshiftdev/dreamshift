import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webpush-'));
delete process.env.TASKDESK_SECRET_VAPID_PRIVATE_KEY;
const { addWebSub, encrypt, endpointAllowed, noteBody, notifyBrowsers, removeWebSub, sendWebPush, vapid, vapidAuth, vapidFrom, webSubscriptions } = await import('./webpush.ts');

const b64url = (b: Buffer) => b.toString('base64url');

/** A browser: its keys, and how it opens a push (RFC 8291 from the receiving side). */
function browser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const keys = { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) };
  const open = (body: Buffer) => {
    const salt = body.subarray(0, 16);
    const rs = body.readUInt32BE(16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const sealed = body.subarray(21 + idlen);
    assert.equal(rs, 4096);
    assert.ok(sealed.length <= rs);
    const secret = ecdh.computeSecret(asPublic);
    const ikm = Buffer.from(hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]), 32));
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const d = createDecipheriv('aes-128-gcm', cek, nonce);
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
    assert.equal(plain[plain.length - 1], 2, 'last record delimiter');
    return plain.subarray(0, plain.length - 1).toString('utf8');
  };
  return { keys, open };
}

const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';

test('encrypt: the browser opens what the server sealed (RFC 8291, aes128gcm)', () => {
  const b = browser();
  const body = encrypt(Buffer.from('{"title":"Hello"}'), b.keys);
  assert.equal(b.open(body), '{"title":"Hello"}');
  // Every push has its own salt and ephemeral key.
  assert.notDeepEqual(encrypt(Buffer.from('x'), b.keys).subarray(0, 86), encrypt(Buffer.from('x'), b.keys).subarray(0, 86));
  assert.throws(() => encrypt(Buffer.alloc(5000), b.keys), /too large/);
});

test('endpointAllowed: only the browsers\' push services, over https', () => {
  assert.equal(endpointAllowed(FCM), true);
  assert.equal(endpointAllowed('https://updates.push.services.mozilla.com/wpush/v2/x'), true);
  assert.equal(endpointAllowed('https://jmt17.google.com/fcm/send/x'), true);
  assert.equal(endpointAllowed('https://web.push.apple.com/QH4'), true);
  assert.equal(endpointAllowed('https://wns2-par02p.notify.windows.com/w/?token=x'), true);
  assert.equal(endpointAllowed('http://fcm.googleapis.com/fcm/send/x'), false);
  assert.equal(endpointAllowed('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(endpointAllowed('https://fcm.googleapis.com.evil.example/x'), false);
  assert.equal(endpointAllowed('https://evilgoogle.com/x'), false);
  assert.equal(endpointAllowed(`https://${'u:p'}@fcm.googleapis.com/x`), false); // credentials in the URL
  assert.equal(endpointAllowed('https://fcm.googleapis.com:8443/x'), false);
  assert.equal(endpointAllowed('not a url'), false);
});

test('addWebSub: checks the keys, one entry per endpoint, the last subscriber owns it', () => {
  const b = browser();
  assert.throws(() => addWebSub({ endpoint: 'https://example.com/push', keys: b.keys }, null), /not supported/);
  assert.throws(() => addWebSub({ endpoint: FCM, keys: { ...b.keys, auth: 'short' } }, null), /auth/);
  assert.throws(() => addWebSub({ endpoint: FCM, keys: { ...b.keys, p256dh: b64url(Buffer.alloc(65, 0xff)) } }, null), /p256dh/);
  addWebSub({ endpoint: FCM, keys: b.keys, name: 'Chrome on Android' }, 'alice');
  addWebSub({ endpoint: FCM, keys: b.keys }, 'bob');
  assert.deepEqual(webSubscriptions().map((s) => [s.endpoint, s.person]), [[FCM, 'bob']]);
  removeWebSub(FCM, 'alice'); // not hers any more
  assert.equal(webSubscriptions().length, 1);
  removeWebSub(FCM, 'bob');
  assert.equal(webSubscriptions().length, 0);
  assert.equal((fs.statSync(path.join(process.env.TASKDESK_DATA!, 'webpush-subs.json')).mode & 0o777).toString(8), '600');
});

test('vapid: made once and kept; the JWT is signed for the push service\'s origin', () => {
  const v = vapid();
  assert.ok(v);
  assert.equal(Buffer.from(v.publicKey, 'base64url').length, 65);
  assert.equal(vapid()?.publicKey, v.publicKey);
  const kept = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'webpush-vapid.json'), 'utf8')) as { d: string };
  assert.equal(vapidFrom(kept.d).publicKey, v.publicKey);
  const header = vapidAuth(v, FCM, 1_700_000_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(m);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString()) as { aud: string; exp: number; sub: string };
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.exp, 1_700_000_000 + 12 * 3600);
  assert.match(claims.sub, /^(mailto:|https:\/\/)/);
  assert.equal(m[4], v.publicKey);
  const pub = Buffer.from(v.publicKey, 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) }, format: 'jwk' });
  assert.equal(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), true);
});

test('sendWebPush: posts the sealed note; a gone subscription is forgotten', async () => {
  const b = browser();
  const sub = addWebSub({ endpoint: FCM, keys: b.keys }, null);
  const calls: { url: string; init: RequestInit }[] = [];
  let status = 201;
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const r = await sendWebPush(sub, { title: 'Deploy', body: 'Done: shipped', taskId: 't1', tag: 't1', urgent: true }, fake);
  assert.deepEqual(r, { ok: true, status: 201 });
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(h['content-encoding'], 'aes128gcm');
  assert.equal(h.urgency, 'high');
  assert.match(h.authorization, /^vapid t=/);
  assert.ok(/^[A-Za-z0-9_-]{1,32}$/.test(h.topic));
  assert.deepEqual(JSON.parse(b.open(Buffer.from(calls[0].init.body as Uint8Array))), { title: 'Deploy', body: 'Done: shipped', taskId: 't1', tag: 't1', urgent: true });
  status = 410;
  assert.deepEqual(await sendWebPush(sub, { title: 'x' }, fake), { ok: false, gone: true, status: 410 });
  assert.equal(webSubscriptions().length, 0);
});

test('notifyBrowsers: only the matching browsers', async () => {
  const a = browser();
  addWebSub({ endpoint: `${FCM}-a`, keys: a.keys }, 'alice');
  addWebSub({ endpoint: `${FCM}-b`, keys: browser().keys }, 'bob');
  const hit: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    hit.push(url);
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  try {
    assert.equal(await notifyBrowsers((s) => s.person === 'alice', { title: 'Hi' }), 1);
  } finally {
    globalThis.fetch = orig;
  }
  assert.deepEqual(hit, [`${FCM}-a`]);
});

test('vapidFrom: a private key with leading zero bytes (Node gives it as 31 bytes) still works', () => {
  const full = Buffer.alloc(32, 7); full[0] = 0;
  const a = vapidFrom(b64url(full));
  const b = vapidFrom(b64url(full.subarray(1)));
  assert.equal(a.publicKey, b.publicKey);
  assert.throws(() => vapidFrom(b64url(Buffer.alloc(33, 1))), /32 bytes/);
});

test('a to-do reminder reaches the browser in the person\'s language; the to-do itself stays as written', async () => {
  const { notifyTodo } = await import('./push.ts');
  const { saveSettings } = await import('./settings.ts');
  const b = browser();
  addWebSub({ endpoint: `${FCM}-todo`, keys: b.keys }, null);
  const sent: Buffer[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url === `${FCM}-todo`) sent.push(Buffer.from(init.body as Uint8Array));
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  const remind = () => notifyTodo({ person: null, key: '2880@2026-12-24', title: 'To-do due in 2 days', body: 'Done', ref: { todo: 't1' }, fire: { before: 2880 } });
  try {
    await remind();
    saveSettings({ language: 'de' }, null);
    await remind();
  } finally {
    globalThis.fetch = orig;
    saveSettings({ language: 'en' }, null);
  }
  assert.deepEqual(sent.map((x) => JSON.parse(b.open(x)).title), ['To-do due in 2 days', 'To-do in 2 Tagen fällig']);
  assert.equal(JSON.parse(b.open(sent[1])).body, 'Done', 'the to-do text is the person\'s own, even when it reads like a server text');
});

test('noteBody: cutting at the title or body limit never splits an emoji in two', () => {
  const note = JSON.parse(noteBody({
    title: 'a'.repeat(118) + '😀' + 'b'.repeat(10),
    body: 'a'.repeat(398) + '😀' + 'b'.repeat(10),
  }).toString('utf8')) as { title: string; body: string };
  assert.equal(note.title, 'a'.repeat(118) + '…');
  assert.equal(note.body, 'a'.repeat(398) + '…');
});

// #2929: a task's push goes to its owner, a Bot's team and its followers; each browser reads it in its person's language.
async function taskBrowsers(people: Record<string, 'de' | 'en' | 'unreadable'>, subs: (string | null)[], patch: object) {
  const { saveSettings } = await import('./settings.ts');
  const { reloadPeople } = await import('./people.ts');
  const { createTask, updateTask } = await import('./store.ts');
  const data = process.env.TASKDESK_DATA!;
  const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
  fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: Object.keys(people).map(person) }));
  reloadPeople();
  for (const [id, lang] of Object.entries(people)) {
    if (lang !== 'unreadable') saveSettings({ language: lang }, id);
    else {
      fs.mkdirSync(path.join(data, 'people', id), { recursive: true });
      fs.writeFileSync(path.join(data, 'people', id, 'settings.json'), '{not json');
    }
  }
  for (const s of webSubscriptions()) removeWebSub(s.endpoint);
  const opened: Record<string, (b: Buffer) => string> = {};
  for (const who of subs) {
    const b = browser();
    addWebSub({ endpoint: `${FCM}-${who ?? 'none'}`, keys: b.keys }, who);
    opened[`${FCM}-${who ?? 'none'}`] = b.open;
  }
  const t = createTask({ prompt: 'ship it', cwd: os.tmpdir(), model: 'opus' });
  const task = updateTask(t.id, { owner: 'ana', title: '', status: 'input', pending: 'reply', ...patch } as never)!;
  /** Sends the task's push; the body each browser got, by its person. */
  const send = async () => {
    const { notifyTask } = await import('./push.ts');
    const bodies: Record<string, string> = {};
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      bodies[url.slice(FCM.length + 1)] = JSON.parse(opened[url](Buffer.from(init.body as Uint8Array))).body;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    try {
      await notifyTask(task);
    } finally {
      globalThis.fetch = orig;
    }
    return bodies;
  };
  return send;
}

test("a task's browser push reads in each receiver's language (#2929)", async () => {
  // Given: ana (de) owns a Bot task with notify: 'team'; ben (en) is on its team; one browser has no person
  const send = await taskBrowsers({ ana: 'de', ben: 'en' }, ['ana', 'ben', null], { bot: { team: ['ben'], notify: 'team' } });
  // When
  const bodies = await send();
  // Then
  assert.deepEqual(bodies, { ana: 'Wartet auf deine Antwort', ben: 'Waits for your reply', none: 'Wartet auf deine Antwort' });
});

test("a follower's browser push reads in the follower's language (#2929)", async () => {
  // Given: ana (de) owns a plain task that ben (en) follows
  const send = await taskBrowsers({ ana: 'de', ben: 'en' }, ['ben'], { followers: ['ben'] });
  // When
  const bodies = await send();
  // Then
  assert.deepEqual(bodies, { ben: 'Waits for your reply' });
});

test('a receiver whose settings cannot be read gets English; the others keep theirs (#2929)', async () => {
  // Given: ana's Bot team holds ben (de) and cy, whose settings file is broken
  const send = await taskBrowsers({ ana: 'de', ben: 'de', cy: 'unreadable' }, ['ben', 'cy'], { bot: { team: ['ben', 'cy'], notify: 'team' } });
  // When
  const bodies = await send();
  // Then
  assert.deepEqual(bodies, { ben: 'Wartet auf deine Antwort', cy: 'Waits for your reply' });
});
