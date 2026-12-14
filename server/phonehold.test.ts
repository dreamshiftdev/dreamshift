// Phones wait while their person uses Taskdesk on a computer: the rules (phonehold.ts) and the push watcher end to end
// (push.ts `startPush` with a sender of the test's own, on the test runner's clock): a held notification comes once
// the person stopped, never when the task was answered meanwhile, at once with the switch off (the default), and a
// restart of the service does not drop it.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-hold-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const hold = await import('./phonehold.ts');
const clip = await import('./clipboard.ts');
const store = await import('./store.ts');
const push = await import('./push.ts');
const { getSettings, saveSettings } = await import('./settings.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const { DESK_IDLE, HOLD_SLACK } = hold;
const HELD_FILE = path.join(process.env.TASKDESK_DATA, 'push-held.json');
const heldNow = (): Record<string, unknown> => (fs.existsSync(HELD_FILE) ? JSON.parse(fs.readFileSync(HELD_FILE, 'utf8')) : {});

test('holdLeft: a person is at the computer until DESK_IDLE after their last click or key', () => {
  const now = 1_000_000;
  assert.equal(hold.holdLeft([], now), 0, 'no window: not at a computer');
  assert.equal(hold.holdLeft([{ at: now - 10_000 }], now), DESK_IDLE - 10_000);
  assert.equal(hold.holdLeft([{ at: now - DESK_IDLE - 50_000 }, { at: now - 30_000 }], now), DESK_IDLE - 30_000, 'the window used last counts');
  assert.equal(hold.holdLeft([{ at: now - DESK_IDLE }], now), 0);
  assert.equal(hold.holdLeft([{ at: now - DESK_IDLE - 1 }], now), 0);
  assert.ok(DESK_IDLE <= clip.WINDOW_RECENT, 'clipboard.ts forgets a window after WINDOW_RECENT');
});

test('mayHold: the person’s switch; an approval and a priority task never wait', () => {
  assert.equal(hold.mayHold(true, 'question', false), true);
  assert.equal(hold.mayHold(true, 'done', false), true);
  assert.equal(hold.mayHold(true, 'problem', false), true);
  assert.equal(hold.mayHold(true, 'reminder', false), true);
  assert.equal(hold.mayHold(false, 'question', false), false, 'the switch is off');
  assert.equal(hold.mayHold(true, 'approval', false), false, 'the phone itself answers an approval');
  assert.equal(hold.mayHold(true, 'question', true), false, 'a priority task must not be missed');
});

test('holdPlan: who gets it now, who later, and when to look again', () => {
  assert.deepEqual(hold.holdPlan([]), { now: [], later: [], again: 0 });
  assert.deepEqual(hold.holdPlan([['ann', 0]]), { now: ['ann'], later: [], again: 0 });
  assert.deepEqual(hold.holdPlan([['ann', 90_000]]), { now: [], later: ['ann'], again: 90_000 + HOLD_SLACK });
  assert.deepEqual(hold.holdPlan<string | null>([['ann', 90_000], ['bob', 0], [null, 20_000]]), { now: ['bob'], later: ['ann', null], again: 20_000 + HOLD_SLACK }, 'the first hold to end sets the next look');
});

test('heldOf: only well-formed entries of push-held.json are kept', () => {
  assert.deepEqual(hold.heldOf(null), {});
  assert.deepEqual(hold.heldOf([1]), {});
  assert.deepEqual(hold.heldOf({ a: { from: 'working', people: [null] }, b: { people: ['ann', 7, 'bob'] }, c: { people: [] }, d: 'x', e: { from: 3, people: ['ann'] } }), {
    a: { from: 'working', people: [null] },
    b: { people: ['ann', 'bob'] },
    e: { people: ['ann'] },
  });
});

// ---------- the watcher ----------

const phone = { token: 'a'.repeat(64), env: 'production' as const, person: null, at: 0 };
// A phone reached through the relay makes push "set up" (pushConfigured); without its key nothing is ever sent to it.
push.registerDevice({ token: phone.token, name: 'phone' }, null, { relay: { url: 'https://relay.example.com', handle: 'h', secret: 's' } });

const newTask = () => store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
/** The agent stops and the task lands in Needs you. */
const land = (id: string) => {
  store.updateTask(id, { status: 'working', busy: true, pending: null });
  store.updateTask(id, { status: 'input', busy: false, pending: 'ask' });
};
const useWindow = (person: string | null = null) => clip.noteWindowUse('w1', 'desktop', person);
/** The person turned "Hold phone notifications while you use Taskdesk on a computer" on (it is off by default). */
const switchOn = () => saveSettings({ phoneHold: true }, null);

// What waited when the service stopped: one task that still waits, one that is gone.
const restored = newTask();
store.updateTask(restored.id, { status: 'input', busy: false, pending: 'ask' });
fs.writeFileSync(HELD_FILE, JSON.stringify({ [restored.id]: { from: 'working', people: [null] }, gone: { people: [null] }, junk: 1 }));

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
const sent: { id: string; phones: (string | null)[]; browsers: boolean }[] = [];
push.startPush(async (task, _before, part = {}) => {
  sent.push({ id: task.id, phones: push.devicesFor(task).filter((d) => part.phones?.(d) ?? true).map((d) => d.person), browsers: part.browsers !== false });
  return 0;
});
const of = (id: string) => sent.filter((s) => s.id === id).map(({ phones, browsers }) => ({ phones, browsers }));

test('a restart of the service: what waited is looked at again after DESK_IDLE and goes to the phones', () => {
  mock.timers.tick(DESK_IDLE - 1);
  assert.deepEqual(of(restored.id), [], 'the windows get DESK_IDLE to report use first');
  mock.timers.tick(1);
  assert.deepEqual(of(restored.id), [{ phones: [null], browsers: false }]);
  assert.deepEqual(heldNow(), {}, 'nothing waits any more, the gone task too');
});

test('off by default: the phones get every notification at once, also at a computer', () => {
  assert.equal(getSettings(null).phoneHold, false, 'nobody’s notifications change before they turn it on');
  clip.resetClipboard();
  const t = newTask();
  useWindow();
  land(t.id);
  mock.timers.tick(2000);
  assert.deepEqual(of(t.id), [{ phones: [null], browsers: true }]);
  assert.deepEqual(heldNow(), {});
  mock.timers.tick(DESK_IDLE * 2);
  assert.equal(of(t.id).length, 1, 'once');
});

test('nobody at a computer: the phones and the browsers get it after the usual 2 s', () => {
  switchOn();
  clip.resetClipboard();
  const t = newTask();
  land(t.id);
  mock.timers.tick(1999);
  assert.deepEqual(of(t.id), []);
  mock.timers.tick(1);
  assert.deepEqual(of(t.id), [{ phones: [null], browsers: true }]);
  assert.deepEqual(heldNow(), {});
});

test('at a computer: the browsers get it at once, the phones once the person stopped for DESK_IDLE', () => {
  switchOn();
  clip.resetClipboard();
  const t = newTask();
  useWindow();
  land(t.id);
  mock.timers.tick(2000);
  assert.deepEqual(of(t.id), [{ phones: [], browsers: true }], 'the phone waits');
  assert.deepEqual(heldNow(), { [t.id]: { from: 'working', people: [null] } }, 'kept for a restart');
  mock.timers.tick(DESK_IDLE - 2000 + HOLD_SLACK - 1);
  assert.equal(of(t.id).length, 1);
  mock.timers.tick(1);
  assert.deepEqual(of(t.id)[1], { phones: [null], browsers: false }, 'the phone gets it, the browsers not again');
  assert.deepEqual(heldNow(), {});
  mock.timers.tick(DESK_IDLE * 2);
  assert.equal(of(t.id).length, 2, 'once');
});

test('still at the computer when the hold ends: it waits on, until DESK_IDLE after the last use', () => {
  switchOn();
  clip.resetClipboard();
  const t = newTask();
  useWindow();
  land(t.id);
  mock.timers.tick(2000);
  mock.timers.tick(60_000);
  useWindow(); // a click a minute later
  mock.timers.tick(DESK_IDLE - 62_000 + HOLD_SLACK);
  assert.equal(of(t.id).length, 1, 'the first look again finds the person still there');
  assert.deepEqual(Object.keys(heldNow()), [t.id]);
  mock.timers.tick(62_000 + HOLD_SLACK);
  assert.deepEqual(of(t.id)[1], { phones: [null], browsers: false });
});

test('answered at the computer meanwhile: the phones never get it', () => {
  switchOn();
  clip.resetClipboard();
  const t = newTask();
  useWindow();
  land(t.id);
  mock.timers.tick(2000);
  assert.deepEqual(Object.keys(heldNow()), [t.id]);
  store.updateTask(t.id, { status: 'working', busy: true, pending: null }); // the person answered, the agent goes on
  assert.deepEqual(heldNow(), {});
  mock.timers.tick(DESK_IDLE * 2);
  assert.deepEqual(of(t.id), [{ phones: [], browsers: true }]);
});

test('the switch turned off again: the phones get every notification at once, also at a computer', () => {
  switchOn();
  clip.resetClipboard();
  saveSettings({ phoneHold: false }, null);
  const t = newTask();
  useWindow();
  land(t.id);
  mock.timers.tick(2000);
  assert.deepEqual(of(t.id), [{ phones: [null], browsers: true }]);
  assert.deepEqual(heldNow(), {});
});

test('holdWaits: an approval and a priority task never wait; each person by their own windows and switch', () => {
  switchOn();
  clip.resetClipboard();
  const now = Date.now();
  const t = newTask();
  store.updateTask(t.id, { status: 'input', busy: false, pending: 'ask' });
  useWindow();
  const one = { now, devices: [phone] };
  assert.deepEqual(push.holdWaits(t, 'working', undefined, one), [[null, DESK_IDLE]]);
  assert.deepEqual(push.holdWaits(t, 'working', [], one), [], 'only the people who still wait');
  assert.deepEqual(push.holdWaits({ ...t, priority: { at: now, until: null } }, 'working', undefined, one), [[null, 0]], 'a priority task');
  assert.deepEqual(push.holdWaits(t, 'working', undefined, { now, devices: [{ ...phone, off: ['question'] }] }), [], 'a phone that does not want this kind');
  store.addEvent(t.id, { kind: 'ask', question: 'Approve?', options: [], links: [], commands: [], approval: { url: 'https://example.com' } } as never);
  assert.deepEqual(push.holdWaits(t, 'working', undefined, one), [[null, 0]], 'an approval: the phone answers it');

  clip.resetClipboard();
  const u = newTask();
  store.updateTask(u.id, { status: 'input', busy: false, pending: 'done' });
  const devices = [{ ...phone, person: 'ann' }, { ...phone, token: 'b'.repeat(64), person: 'bob' }, { ...phone, token: 'c'.repeat(64), person: 'ann' }];
  useWindow('ann');
  assert.deepEqual(push.holdWaits(u, 'working', undefined, { now, devices, on: () => true }), [['ann', DESK_IDLE], ['bob', 0]], 'ann is at a computer, bob is not; one entry per person');
  assert.deepEqual(push.holdWaits(u, 'working', undefined, { now, devices, on: (p) => p !== 'ann' }), [['ann', 0], ['bob', 0]], 'ann turned it off');
  assert.deepEqual(push.holdWaits(u, 'working', undefined, { now, devices }), [['ann', 0], ['bob', 0]], 'a person this server does not know is never held');
});

test('the switch: each person’s own, saved by POST /api/settings; only a saved true turns it on', async () => {
  const on = (await callApi(LOCAL_CTX, 'POST', '/api/settings', { phoneHold: true })) as { status: number; body: { phoneHold: boolean } };
  assert.equal(on.status, 200);
  assert.equal(on.body.phoneHold, true);
  assert.equal(getSettings(null).phoneHold, true);
  assert.equal(((await callApi(LOCAL_CTX, 'POST', '/api/settings', { phoneHold: false })) as { body: { phoneHold: boolean } }).body.phoneHold, false);
  assert.equal(getSettings(null).phoneHold, false);
});
