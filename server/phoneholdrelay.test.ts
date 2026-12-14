// The hold with the real sender, end to end: the push watcher (push.ts `startPush`, on the test runner's clock) →
// notifyTask → pushrelay.ts → the relay Worker (push-relay/src/index.js, in memory) → a fake Apple. What Apple gets is
// what the phone gets, and when; the phone opens the blob with its key. phonehold.test.ts checks the watcher's rules
// with a sender of its own; here the real notification must go out at once with the switch off, late and once with
// it on, never when the task was answered meanwhile, and at once for a priority task.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-holdrelay-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PUSH_RELAY = 'https://relay.example.com/api/taskdesk-push/v1';
delete process.env.TASKDESK_SECRET_APNS_KEY;
delete process.env.TASKDESK_APNS_KEY;
delete process.env.TASKDESK_APNS_KEY_FILE;
delete process.env.TASKDESK_SECRET_FCM_KEY;
delete process.env.TASKDESK_FCM_KEY;
delete process.env.TASKDESK_FCM_KEY_FILE;

const { DESK_IDLE, HOLD_SLACK } = await import('./phonehold.ts');
const clip = await import('./clipboard.ts');
const store = await import('./store.ts');
const push = await import('./push.ts');
const { open } = await import('./pushrelay.ts');
const { saveSettings } = await import('./settings.ts');
const relayMod = './../push-relay/src/index.js';
const relay = (await import(relayMod)).default as { fetch: (r: Request, env: object) => Promise<Response> };
const d1Mod = './../push-relay/fake-d1.mjs';
const { fakeD1 } = (await import(d1Mod)) as { fakeD1: () => object };

// The relay Worker with a key of the test's own, and Apple: everything that is not the relay.
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const relayEnv = { DB: fakeD1(), TOPIC: 'com.example.taskdesk', PAUSED: '0', APNS_KEY: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64'), APNS_KEY_ID: 'KEYIDXXXXX', APNS_TEAM_ID: 'TEAMIDXXXX' };
const apple: { aps: Record<string, unknown>; e?: string }[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://relay.example.com/')) {
    if (!init?.method) return relay.fetch(new Request(url), relayEnv);
    return relay.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: init?.body as string }), relayEnv);
  }
  apple.push(JSON.parse(String(init?.body)));
  return new Response('', { status: 200 });
}) as typeof fetch;

// The phone: signed up through the relay like the app does, with the key only it and this server have.
const KEY = randomBytes(32);
const phone = await push.registerPhone({ token: 'cd'.repeat(32), env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: KEY.toString('base64') }, null);
assert.equal(phone.configured, true);
assert.ok(phone.device.relay?.handle, 'the phone goes through the relay');

type Shown = { aps: { alert?: { title?: string; body?: string }; 'interruption-level'?: string }; taskId?: string; priority?: boolean };
/** The alerts the phone showed for a task: what it opened from Apple's pushes with its key. */
const shown = (id: string) => apple.flatMap((a) => (a.e ? [open(KEY, a.e) as Shown] : [])).filter((o) => o.taskId === id && o.aps.alert);

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
// The real sender; the test only keeps its promises, to know when the relay and Apple have answered.
const sends: Promise<unknown>[] = [];
push.startPush((task, before, part) => {
  const p = push.notifyTask(task, before, part);
  sends.push(p);
  return p;
});
/** The clock goes on, and everything the watcher handed to the sender meanwhile has left. */
const pass = async (ms: number) => {
  mock.timers.tick(ms);
  while (sends.length) await sends.shift();
};

const useWindow = () => clip.noteWindowUse('w1', 'desktop', null);
/** A task whose agent asks a question: it lands in Needs you. `card`: the question's card. */
const ask = (title: string, question: string, more: Parameters<typeof store.updateTask>[1] = {}) => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', title });
  store.updateTask(t.id, { status: 'working', busy: true, pending: null, ...more });
  const card = store.addEvent(t.id, { kind: 'ask', question, options: [], links: [], commands: [] } as never).id;
  store.updateTask(t.id, { status: 'input', busy: false, pending: 'ask' });
  return { id: t.id, card };
};

test('the switch off (the default), at a computer: the phone gets the notification after the usual 2 s', async () => {
  clip.resetClipboard();
  useWindow();
  const { id } = ask('Release notes', 'Ship it today?');
  await pass(1999);
  assert.deepEqual(shown(id), []);
  await pass(1);
  assert.deepEqual(shown(id).map((o) => o.aps.alert), [{ title: 'Release notes', body: 'Ship it today?' }]);
  // Apple itself only saw the fixed words, never the task's.
  assert.ok(!JSON.stringify(apple.map((a) => a.aps)).includes('Release notes'));
});

test('the switch on, at a computer: nothing reaches the phone until DESK_IDLE after the last use, then once', async () => {
  saveSettings({ phoneHold: true }, null);
  clip.resetClipboard();
  useWindow();
  const { id } = ask('Migration', 'Run it on staging first?');
  await pass(2000);
  assert.deepEqual(shown(id), [], 'held');
  await pass(DESK_IDLE - 2000 + HOLD_SLACK - 1);
  assert.deepEqual(shown(id), [], 'still held a moment before the hold ends');
  await pass(1);
  assert.deepEqual(shown(id).map((o) => o.aps.alert), [{ title: 'Migration', body: 'Run it on staging first?' }], 'the whole notification, late');
  await pass(DESK_IDLE * 2);
  assert.equal(shown(id).length, 1, 'once');
});

test('the switch on, answered at the computer meanwhile: no notification for the task ever reaches the phone', async () => {
  saveSettings({ phoneHold: true }, null);
  clip.resetClipboard();
  useWindow();
  const { id, card } = ask('Rename', 'Keep the old name as an alias?');
  await pass(2000);
  // The person answers the card in the window, the agent goes on.
  store.patchEvent(id, card, { answered: true });
  store.updateTask(id, { status: 'working', busy: true, pending: null });
  await pass(DESK_IDLE * 2);
  assert.deepEqual(shown(id), []);
});

test('the switch on, at a computer, a priority task: the phone gets it at once, time-sensitive', async () => {
  saveSettings({ phoneHold: true }, null);
  clip.resetClipboard();
  useWindow();
  const { id } = ask('Outage', 'Roll back now?', { priority: { at: Date.now(), until: null } });
  await pass(2000);
  const got = shown(id);
  assert.deepEqual(got.map((o) => o.aps.alert), [{ title: '⚡ Outage', body: 'Roll back now?' }]);
  assert.equal(got[0].aps['interruption-level'], 'time-sensitive');
  assert.equal(got[0].priority, true);
});
