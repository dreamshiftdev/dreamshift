// A notification that cannot go now goes again, and only while it is still wanted (pushretry.ts, push.ts, webpush.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createECDH, generateKeyPairSync, randomBytes } from 'node:crypto';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pushretry-'));
process.env.TASKDESK_PUSH_RELAY = 'https://relay.example.com/v1';
process.env.TASKDESK_APNS_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
process.env.TASKDESK_APNS_KEY_ID = 'KEYIDXXXXX';
process.env.TASKDESK_APNS_TEAM_ID = 'TEAMIDXXXX';
process.env.TASKDESK_APNS_TOPIC = 'com.example.own';

const { deliver, WAITS } = await import('./pushretry.ts');
const { notifyPerson, notifyTask, registerDevice, registerPhone, removeDevice } = await import('./push.ts');
const { addWebSub, removeWebSub } = await import('./webpush.ts');
const { createTask, getTask, updateTask } = await import('./store.ts');

const TOKEN = 'ab'.repeat(32);
const busy = (after?: number) => Response.json({ ok: false, error: 'apple_unavailable' }, { status: 503, headers: after ? { 'retry-after': String(after) } : {} });
const fine = () => Response.json({ ok: true });

/** Lets what is on its way finish; the timers are the test's (t.mock.timers), so only the event loop turns. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};
const pass = async (t: TestContext, ms: number) => {
  t.mock.timers.tick(ms);
  await settle();
};
const waitingTask = (title: string) => {
  const t = createTask({ title, prompt: 'x', cwd: '/tmp', model: 'opus' });
  updateTask(t.id, { status: 'input', pending: 'done', busy: false });
  return getTask(t.id)!;
};
/** A phone signed up at the relay, which gives `answers` in turn and then takes everything. Returns the sends it got. */
async function relayPhone(t: TestContext, answers: (() => Response)[]) {
  const sends: unknown[] = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (u: string, i?: RequestInit) => {
    if (!i?.method) return Response.json({ topic: 'com.example.app', fcm: 'x' });
    if (u.endsWith('/register')) return Response.json({ handle: 'h'.repeat(24), secret: 's'.repeat(32) });
    if (!u.endsWith('/send')) return fine();
    sends.push(JSON.parse(String(i.body)));
    return (answers.shift() ?? fine)();
  });
  await registerPhone({ token: TOKEN, env: 'production', name: 'iPhone', bundle: 'com.example.app', key: randomBytes(32).toString('base64') }, null);
  t.after(() => removeDevice(TOKEN));
  return sends;
}

test('deliver: again after each wait until it is taken, not before the service asked, and not for ever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let n = 0;
  assert.equal(await deliver('a', async () => ({ ok: ++n === 3, again: true, after: n === 1 ? 30_000 : undefined })), false);
  await pass(t, 29_999);
  assert.equal(n, 1);
  await pass(t, 1);
  assert.equal(n, 2);
  await pass(t, WAITS[1]);
  assert.equal(n, 3);
  await pass(t, WAITS[4]);
  assert.equal(n, 3);

  n = 0;
  await deliver('b', async () => (n++, { ok: false, again: true }));
  for (const w of [...WAITS, ...WAITS]) await pass(t, w);
  assert.equal(n, 1 + WAITS.length);
});

test('deliver: a newer one about the same subject replaces what waits, also while the old one is on its way', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent: string[] = [];
  let fail = (_: { ok: boolean; again: boolean }) => {};
  const old = deliver('c', () => (sent.push('old'), new Promise((r) => (fail = r))));
  assert.equal(await deliver('c', async () => (sent.push('new'), { ok: sent.length > 2, again: true })), false);
  fail({ ok: false, again: true });
  assert.equal(await old, false);
  await pass(t, WAITS[0]);
  assert.deepEqual(sent, ['old', 'new', 'new']);
});

test('the relay is busy: the push goes once it can', async (t) => {
  const sends = await relayPhone(t, [() => busy(60)]);
  assert.equal(await notifyTask(waitingTask('Deploy?')), 0);
  await pass(t, 59_999);
  assert.equal(sends.length, 1);
  await pass(t, 1);
  assert.equal(sends.length, 2);
  await pass(t, WAITS[4]);
  assert.equal(sends.length, 2);
});

test('no network: the push goes once there is one', async (t) => {
  const sends = await relayPhone(t, [() => { throw new TypeError('fetch failed'); }]);
  await notifyTask(waitingTask('Deploy?'));
  await pass(t, WAITS[0]);
  assert.equal(sends.length, 2);
});

test('answered, stopped, muted or signed over to another person meanwhile: nothing goes', async (t) => {
  const sends = await relayPhone(t, [busy, busy, busy, busy]);
  const answered = waitingTask('answered');
  await notifyTask(answered);
  updateTask(answered.id, { status: 'working', pending: null, busy: true });
  await pass(t, WAITS[0]);
  assert.equal(sends.length, 1);

  const stopped = waitingTask('stopped');
  await notifyTask(stopped);
  updateTask(stopped.id, { pending: 'stopped' });
  await pass(t, WAITS[0]);
  assert.equal(sends.length, 2);

  await notifyTask(waitingTask('muted'));
  // Kept as the relay's phone: under its token's hash, with the sign-up.
  const { token, key, relay, bundle } = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8'))[0];
  const register = (person: string | null, muted = false) => registerDevice({ token, env: 'production', name: 'iPhone', muted }, person, { key, relay, bundle });
  register(null, true);
  await pass(t, WAITS[0]);
  assert.equal(sends.length, 3);
  register(null);

  await notifyTask(waitingTask('signed over'));
  register('bob');
  await pass(t, WAITS[0]);
  assert.equal(sends.length, 4);
});

test("a refusal is final: the relay's 502 is Apple's own no", async (t) => {
  const sends = await relayPhone(t, [() => Response.json({ ok: false, error: 'apple_refused' }, { status: 502 })]);
  await notifyTask(waitingTask('Deploy?'));
  for (const w of WAITS) await pass(t, w);
  assert.equal(sends.length, 1);
});

test('what cannot be checked again (an account notice) goes again for a minute only', async (t) => {
  const sends = await relayPhone(t, Array(9).fill(busy));
  await notifyPerson(null, 'Sign in again', 'The AI account signed out.');
  for (const w of WAITS) await pass(t, w);
  assert.equal(sends.length, 3);
});

test('a browser whose push service is busy gets it later, one that unsubscribed does not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ecdh = createECDH('prime256v1');
  const keys = { p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') };
  const endpoint = 'https://fcm.googleapis.com/fcm/send/retry';
  let posts = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: ++posts === 2 ? 201 : 503 }));
  addWebSub({ endpoint, keys }, null);
  assert.equal(await notifyTask(waitingTask('Deploy?')), 0);
  await pass(t, WAITS[0]);
  await pass(t, WAITS[1]);
  assert.equal(posts, 2);
  await notifyTask(waitingTask('Again?'));
  removeWebSub(endpoint);
  await pass(t, WAITS[0]);
  assert.equal(posts, 3);
});

test('an APNs connection that no longer answers is dropped: the push goes over a new one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const connections: { closed: boolean; got: number }[] = [];
  t.mock.method(http2, 'connect', () => {
    const dead = connections.length === 0;
    const s = Object.assign(new EventEmitter(), {
      closed: false, destroyed: false, got: 0, unref() {},
      close() {
        s.closed = true;
        // The dead one says so late, when the new one is in use: that one must stay.
        setImmediate(() => setImmediate(() => s.emit('close')));
      },
      request() {
        s.got++;
        const req = Object.assign(new EventEmitter(), {
          setTimeout: (_: number, silent: () => void) => dead && setImmediate(silent),
          close: () => req.emit('close'),
          end: () => dead || setImmediate(() => (req.emit('response', { ':status': 200 }), req.emit('end'), req.emit('close'))),
        });
        return req;
      },
    });
    connections.push(s);
    return s as unknown as http2.ClientHttp2Session;
  });
  registerDevice({ token: TOKEN, env: 'production', name: 'iPhone' }, null);
  t.after(() => removeDevice(TOKEN));
  assert.equal(await notifyTask(waitingTask('one')), 0);
  assert.equal(await notifyTask(waitingTask('two')), 1);
  await pass(t, WAITS[0]);
  assert.deepEqual(connections.map((c) => [c.closed, c.got]), [[true, 1], [false, 2]]);
});
