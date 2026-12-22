// The clock and recovery pass over the kept chats of a person who is no longer on the server (add-person.md,
// server/people.ts ownerGone): they change no reminder, care repair, wake-up, Mac wait, stack pick, voice message,
// approval or sign-in check in them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AskEv } from '../web/dock.ts';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-removedclock-'));
Object.assign(process.env, {
  HOME: dir,
  USERPROFILE: dir,
  TASKDESK_DATA: dir,
  TASKDESK_MODE: 'server',
  TASKDESK_PEOPLE_HOME: path.join(dir, 'home'),
  TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'),
  TASKDESK_MOBILE: '0',
  TASKDESK_RUNAS_SUDO: path.join(dir, 'no-sudo'),
  TASKDESK_CLAUDE: path.join(dir, 'no-claude'),
  TASKDESK_ACCOUNT_USAGE: 'off',
  TASKDESK_REPORT_URL: 'off',
});
const ana = { id: 'ana', name: 'ana', linuxUser: 'td-ana', admin: true, git: { name: 'ana', email: 'ana@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
const bob = { ...ana, id: 'bob', name: 'bob', linuxUser: 'td-bob' };
const cid = { ...ana, id: 'cid', name: 'cid', linuxUser: 'td-cid' };
const peopleFile = path.join(dir, 'people.json');
const writePeople = (people: object[]) => fs.writeFileSync(peopleFile, JSON.stringify({ people }));
writePeople([ana]);

const store = await import('./store.ts');
const { reloadPeople } = await import('./people.ts');
const { send, fireReminders, checkWaitingSignIns, startRepairs, recover, tick, notRead, Inbox, isRunning, retryVoiceMessage, MAC_WAIT_MS, approvalDeps, nameJobs, rankTick, gated } = await import('./runner.ts');
const { loadCare } = await import('./care.ts');
const { addProvider, removeProvider } = await import('./providers.ts');
const { saveSettings } = await import('./settings.ts');
const flow = await import('./stackflow.ts');
const { MAC_PLACE } = await import('./macplace.ts');
const { askIsOpen } = await import('../web/dock.ts');
const { viewOf, needsPerson } = await import('../web/view.ts');
const { handoverOffer, takeHandover } = await import('./handover.ts');
const voice = await import('./voice.ts');

const drop = (ids: string[]) => ids.forEach((id) => store.deleteTask(id));
const nextTurn = () => new Promise<void>((r) => setImmediate(r));
const waitTurns = async (n = 2) => { for (let i = 0; i < n; i++) await nextTurn(); };
const restoringPeople = (t: import('node:test').TestContext) => t.after(() => { writePeople([ana]); reloadPeople(); });

/** A saved WAV + metadata a pending voice event points at; the test stubs the transcriber. */
const writeVoice = (person: string, draft?: { before: string; after: string }) => {
  const id = randomUUID();
  const vdir = path.join(dir, 'voice');
  fs.mkdirSync(vdir, { recursive: true });
  const wav = Buffer.alloc(44);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(0, 40);
  fs.writeFileSync(path.join(vdir, `${id}.wav`), wav);
  fs.writeFileSync(path.join(vdir, `${id}.json`), JSON.stringify({ id, seconds: 0.1, person, lang: 'auto', draft }));
  return id;
};
const addPendingVoice = (taskId: string, vid: string) => store.addEvent(taskId, { kind: 'user', text: '', by: 'person', mode: 'continue', voice: { id: vid, seconds: 0.1, state: 'pending' } } as never);

test("reminders skip a removed person's chats; an active person's reminder still fires", (t) => {
  const bobsFollow = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const bobsPlain = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const anas = store.createTask({ prompt: 'y', cwd: dir, model: 'opus', owner: 'ana' }).id;
  t.after(() => drop([bobsFollow, bobsPlain, anas]));
  const now = Date.now();
  store.updateTask(bobsFollow, { status: 'input', pending: null, remindAt: now - 2000, remindThen: { reply: 'Send the report', by: 'bob' } } as never);
  store.updateTask(bobsPlain, { status: 'input', pending: 'done', remindAt: now - 1000 } as never);
  store.updateTask(anas, { status: 'input', pending: null, remindAt: now - 1000, remindThen: { reply: 'Check the build', by: 'ana' } } as never);
  const calls: unknown[][] = [];
  fireReminders(now, (async (...a: unknown[]) => void calls.push(a)) as never);
  assert.deepEqual(calls.map((a) => a[0]), [anas]);
  assert.equal(store.getTask(bobsFollow)!.remindAt, now - 2000);
  assert.deepEqual(store.getTask(bobsFollow)!.remindThen, { reply: 'Send the report', by: 'bob' });
  assert.equal(store.getTask(bobsPlain)!.remindAt, now - 1000);
  assert.equal(store.getTask(bobsPlain)!.pending, 'done');
  assert.ok(!store.getEvents(bobsFollow).some((e) => e.kind === 'activity' && e.act === 'reminded'));
  assert.ok(!store.getEvents(bobsPlain).some((e) => e.kind === 'activity' && e.act === 'reminded'));
});

test("waiting sign-in checks skip a removed person's chat and still check an active person's", async (t) => {
  const p = addProvider({ kind: 'antigravity' });
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: '', provider: p.id, owner: 'bob' }).id;
  const anas = store.createTask({ prompt: 'y', cwd: dir, model: '', provider: p.id, owner: 'ana' }).id;
  t.after(() => {
    drop([bobs, anas]);
    removeProvider(p.id);
  });
  store.updateTask(bobs, { status: 'input', pending: 'limit', limitSignedOut: true } as never);
  store.updateTask(anas, { status: 'input', pending: 'limit', limitSignedOut: true } as never);
  const checked: (string | null)[] = [];
  await checkWaitingSignIns(async (_provider, person) => {
    checked.push(person);
    return { ready: false, usage: [] };
  });
  assert.deepEqual(checked, ['ana']);
});

test("a removed person's waiting Google check does not confirm after the probe finds them gone", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const p = addProvider({ kind: 'antigravity' });
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: '', provider: p.id, owner: 'bob' }).id;
  t.after(() => {
    drop([bobs]);
    removeProvider(p.id);
  });
  store.updateTask(bobs, { status: 'input', pending: 'limit', limitSignedOut: true, googleVerificationAt: Date.now() } as never);
  let confirms = 0;
  await checkWaitingSignIns(
    async (_provider, person) => {
      if (person === 'bob') {
        writePeople([ana]);
        reloadPeople();
      }
      return { ready: true, usage: [] };
    },
    async () => {
      confirms++;
      return true;
    },
  );
  assert.equal(confirms, 0, 'the removed account is not asked for a Google prompt');
  assert.equal(store.getTask(bobs)!.pending, 'limit');
});

test("a queued care repair of a removed person's chat is dropped, not retried with an Unknown person error", (t) => {
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => drop([bobs]));
  store.updateTask(bobs, { status: 'input', pending: null } as never);
  fs.mkdirSync(path.join(dir, 'care'), { recursive: true });
  const at = Date.now();
  fs.writeFileSync(
    path.join(dir, 'care', 'bob.json'),
    JSON.stringify({
      failures: [{ id: 'f1', at, last: at, count: 1, kind: 'run-failed', task: bobs, title: 'x', job: 'j1', cron: '0 9 * * *', text: 'x', repair: { state: 'queued', at } }],
      repairs: {},
    }),
  );
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
  try {
    startRepairs(at);
  } finally {
    console.error = orig;
  }
  assert.deepEqual(logged.filter((l) => /Unknown person/.test(l)), []);
  assert.equal(loadCare('bob').failures[0]?.repair?.state, 'dropped');
  assert.equal(store.getEvents(bobs).length, 0);
});

test("a wake-up armed before a person is removed does not run and leaves the saved wake on the record", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  t.after(() => t.mock.timers.reset());
  writePeople([ana, bob]);
  reloadPeople();
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => {
    drop([bobs]);
    writePeople([ana]);
    reloadPeople();
  });
  const wake = { reason: 'credits', at: now + 80, provider: 'claude' };
  store.updateTask(bobs, { status: 'input', pending: 'limit', limitResetsAt: null, wakeups: { due: [wake], tries: { credits: 1 } } } as never);
  recover();
  writePeople([ana]);
  reloadPeople();
  t.mock.timers.tick(80);
  await waitTurns(3);
  const nowTask = store.getTask(bobs)!;
  assert.equal(nowTask.pending, 'limit');
  assert.deepEqual(nowTask.wakeups, { due: [wake], tries: { credits: 1 } });
  assert.equal(store.getEvents(bobs).length, 0);
});

test("a crash-retry wake armed before removal does not resume and keeps the saved record", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  t.after(() => t.mock.timers.reset());
  writePeople([ana, bob]);
  reloadPeople();
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => {
    drop([bobs]);
    writePeople([ana]);
    reloadPeople();
  });
  const wake = { reason: 'retry', at: now + 50, note: 'Continue where you stopped.' };
  store.updateTask(bobs, { status: 'working', busy: false, pending: null, sessionId: null, queue: [], wakeups: { due: [wake], tries: { crash: 1 } } } as never);
  recover();
  writePeople([ana]);
  reloadPeople();
  t.mock.timers.tick(50);
  await waitTurns(3);
  const got = store.getTask(bobs)!;
  assert.equal(got.status, 'working');
  assert.equal(got.pending, null);
  assert.deepEqual(got.wakeups, { due: [wake], tries: { crash: 1 } });
  assert.equal(store.getEvents(bobs).length, 0);
});

test("recovery leaves a removed person's kept chats alone", (t) => {
  const cut = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const wakes = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const busy = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => drop([cut, wakes, busy]));
  store.updateTask(cut, { status: 'working', busy: false, pending: null, sessionId: 'session-1', queue: [] } as never);
  store.updateTask(wakes, {
    status: 'working',
    busy: false,
    pending: null,
    sessionId: null,
    queue: [],
    wakeups: { due: [{ reason: 'retry', at: Date.now() + 60_000 }], tries: { crash: 1 } },
  } as never);
  store.updateTask(busy, { status: 'working', busy: true, pending: null, sessionId: 'session-2', queue: [] } as never);
  recover();
  assert.equal(store.getTask(cut)!.status, 'working');
  assert.equal(store.getEvents(cut).length, 0);
  assert.equal(store.getTask(wakes)!.status, 'working');
  assert.equal(store.getTask(wakes)!.pending, null);
  assert.equal(store.getEvents(wakes).length, 0);
  assert.equal(store.getTask(busy)!.owner, 'bob');
  assert.equal(store.getTask(busy)!.busy, true, 'an interrupted chat with no handover is left alone');
  assert.equal(store.getEvents(busy).length, 0);
});

test("a Mac wait timer armed before removal does nothing when it later fires", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  t.after(() => t.mock.timers.reset());
  writePeople([ana, bob]);
  reloadPeople();
  const mac = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => {
    drop([mac]);
    writePeople([ana]);
    reloadPeople();
  });
  const since = now - MAC_WAIT_MS - 1000;
  store.updateTask(mac, { status: 'working', busy: false, pending: null, place: MAC_PLACE, macWait: since, queue: [] } as never);
  recover();
  writePeople([ana]);
  reloadPeople();
  t.mock.timers.tick(MAC_WAIT_MS + 60_000);
  await waitTurns(3);
  const got = store.getTask(mac)!;
  assert.equal(got.owner, 'bob');
  assert.equal(got.status, 'working');
  assert.equal(got.pending, null);
  assert.equal(got.place, MAC_PLACE);
  assert.equal(got.macWait, since);
  assert.equal(store.getEvents(mac).length, 0);
});

const bobCtx = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const anaCtx = { person: 'ana', actor: { kind: 'person' as const, person: 'ana' } };

function acceptedChat(t: import('node:test').TestContext) {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const task = store.createTask({ prompt: 'x', cwd: path.join(dir, 'home', 'td-bob'), model: 'opus', owner: 'bob' });
  t.after(() => drop([task.id]));
  store.updateTask(task.id, { status: 'working', busy: true, pending: null, sessionId: 'session-1' });
  assert.ok(!('error' in handoverOffer(bobCtx, task, 'ana')));
  const taken = takeHandover(anaCtx, task);
  assert.ok('waits' in taken && taken.waits);
  return task.id;
}

function removeBob() {
  writePeople([ana]);
  reloadPeople();
}

// Start with only the state on disk. Never let a live test inbox, transcription or timer cross the restart.
function restart(code: string) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import * as store from './server/store.ts';
    import * as runner from './server/runner.ts';
    import * as voice from './server/voice.ts';
    import { until } from './server/testuntil.ts';
    import { mock } from 'node:test';
    ${code}
    store.flushTasks();
    process.exit(0);
  `], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(child.status, 0, child.stderr);
}

test('an abrupt restart holds messages only the live inbox had, in order, across two starts', (t) => {
  const id = acceptedChat(t);
  const inbox = new Inbox(id);
  for (const text of ['Keep the draft', 'Add the appendix']) {
    const ev = store.addEvent(id, { kind: 'user', text, by: 'person', person: 'bob', mode: 'continue' });
    inbox.push(text, [ev.id]);
  }
  assert.deepEqual(store.getTask(id)!.queue, []);
  store.flushTasks(); // No drain or relay snapshot. Only the events made it to disk.
  removeBob();
  for (let start = 1; start <= 2; start++) {
    restart(`
      const id = ${JSON.stringify(id)};
      runner.recover();
      runner.tick();
      await new Promise(setImmediate);
      const task = store.getTask(id);
      assert.equal(task.owner, 'ana');
      assert.equal(task.pending, 'stopped');
      assert.deepEqual(task.unread?.map((m) => m.text), ['Keep the draft', 'Add the appendix']);
      assert.deepEqual(runner.notRead(task, []), []);
      assert.equal(store.getEvents(id).filter((e) => e.kind === 'user').length, 2);
      assert.equal(runner.isRunning(id), false);
    `);
  }
});

test('a handover holds unread, buffered and saved messages once in chat order and leaves an open card', async (t) => {
  const id = acceptedChat(t);
  const inbox = new Inbox(id);
  const ids = ['buffered', 'already held', 'saved', 'relayed', 'later'].map((text) => {
    const ev = store.addEvent(id, { kind: 'user', text, by: 'person', person: 'bob', mode: 'continue', queued: true });
    inbox.push(text, [ev.id]);
    return ev.id;
  });
  store.patchEvent(id, ids[2], { sendingNow: true });
  store.updateTask(id, {
    unread: [{ text: 'already held', evIds: [ids[1]] }],
    relay: {
      unit: 'test', offset: 0, pending: [], at: Date.now(),
      run: {
        mode: 'continue', firstUuid: 'first',
        unread: [['first', { text: 'Start', evIds: [] }], ['next', { text: 'relayed with context', evIds: [ids[3]] }]],
      },
    },
    queue: [{ text: 'already held', mode: 'continue', evIds: [ids[1]] }, { text: 'saved with context', mode: 'continue', evIds: [ids[2]] }],
  });
  const card = store.addEvent(id, { kind: 'ask', question: 'Which branch?', options: [{ label: 'main' }], links: [], commands: [] });
  removeBob();
  for (let start = 1; start <= 2; start++) {
    recover();
    tick();
    await waitTurns();
    const got = store.getTask(id)!;
    assert.equal(got.owner, 'ana');
    assert.equal(got.busy, false);
    assert.equal(got.ownerOffer, null);
    assert.equal(got.sessionId, null);
    assert.deepEqual(got.queue, []);
    assert.equal(got.status, 'input');
    assert.equal(got.pending, 'stopped');
    assert.equal(viewOf(got), 'input');
    assert.deepEqual(got.unread?.map((m) => m.text), ['buffered', 'already held', 'saved with context', 'relayed with context', 'later']);
    assert.deepEqual(got.unread?.flatMap((m) => m.evIds), ids);
    assert.deepEqual(notRead(got, []), []);
    const rows = store.getEvents(id);
    assert.deepEqual(rows.filter((e) => e.kind === 'user' && e.queued && !e.sendingNow).map((e) => e.id), ids);
    assert.ok(!rows.some((e) => e.kind === 'error' || (e.kind === 'user' && e.by !== 'person')));
    assert.equal(isRunning(id), false);
    const open = rows.find((e) => e.id === card.id);
    assert.ok(open?.kind === 'ask' && askIsOpen(open as AskEv));
  }
});

test('a question interrupted while deciding is visible on the first handover recovery', (t) => {
  const id = acceptedChat(t);
  const card = store.addEvent(id, { kind: 'ask', question: 'Which region?', deciding: true, options: [{ label: 'West' }], links: [], commands: [] });
  removeBob();
  recover();
  const row = store.getEvents(id).find((e) => e.id === card.id);
  assert.ok(row?.kind === 'ask' && askIsOpen(row as AskEv));
  assert.equal(store.getTask(id)!.pending, 'stopped');
});

test('a previous handover waiting for placement stays put when another chat moves', (t) => {
  const id = acceptedChat(t);
  const earlier = store.createTask({ prompt: 'earlier', cwd: dir, model: 'opus', owner: 'bob' });
  t.after(() => drop([earlier.id]));
  assert.ok(!('error' in handoverOffer(bobCtx, earlier, 'ana')));
  assert.ok(!('error' in takeHandover(anaCtx, earlier)));
  assert.equal(earlier.owner, 'ana');
  const placeWait = { since: 1, reason: 'busy', text: 'First turn', mode: 'continue' as const, by: 'person' as const, who: 'Ana' };
  store.updateTask(earlier.id, { status: 'working', pending: null, placeWait });
  const count = store.getEvents(earlier.id).length;
  const waiting = acceptedChat(t);
  store.updateTask(waiting, { busy: false, placeWait });
  removeBob();
  recover();
  assert.equal(store.getTask(id)!.pending, 'stopped');
  assert.equal(earlier.status, 'working');
  assert.equal(earlier.pending, null);
  assert.deepEqual(earlier.placeWait, placeWait);
  assert.equal(store.getEvents(earlier.id).length, count);
  assert.equal(store.getTask(waiting)!.owner, 'bob');
  assert.deepEqual(store.getTask(waiting)!.placeWait, placeWait);
});

test('a transferred voice stays stopped through idle scans and a new voice can still be transcribed', async (t) => {
  // Tasks are scanned newest first. The older idle chat tells us when the scan has passed the handover.
  const marker = store.createTask({ prompt: 'marker', cwd: dir, model: 'opus', owner: 'ana' });
  store.updateTask(marker.id, { status: 'input', pending: 'reply' });
  const id = acceptedChat(t);
  const old = addPendingVoice(id, writeVoice('bob'));
  const runs: (string | null)[] = [];
  voice._resetVoice(async (_wav, _lang, person) => {
    runs.push(person);
    return person === 'bob' ? 'Old instruction' : '';
  });
  t.after(() => {
    voice._resetVoice();
    drop([marker.id]);
  });
  removeBob();
  const state = (task: string, event: string) => {
    const row = store.getEvents(task).find((e) => e.id === event);
    return row?.kind === 'user' ? row.voice : null;
  };
  for (let start = 1; start <= 2; start++) {
    const sentinel = addPendingVoice(marker.id, writeVoice('ana'));
    recover();
    await until('the background scan reaches the older chat', () => state(marker.id, sentinel.id)?.state === 'empty');
    assert.deepEqual(runs, Array(start).fill('ana'));
    assert.equal(state(id, old.id)?.state, 'failed');
    assert.equal(state(id, old.id)?.error, voice.STOPPED);
    assert.equal(store.getTask(id)!.pending, 'stopped');
    assert.equal(isRunning(id), false);
  }
  const fresh = addPendingVoice(id, writeVoice('ana'));
  recover();
  await until('the new owner’s own recording is processed', () => state(id, fresh.id)?.state === 'empty');
  assert.deepEqual(runs, ['ana', 'ana', 'ana']);
  assert.equal(retryVoiceMessage(id, old.id), null);
  await until('an explicit retry can use the new owner’s speech settings', () => state(id, old.id)?.state === 'empty');
  assert.deepEqual(runs, ['ana', 'ana', 'ana', 'ana']);
});

test('startup timers leave an old stack pick for review and send only the new owner’s pick', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  t.after(() => t.mock.timers.reset());
  const id = acceptedChat(t);
  const stack = store.addEvent(id, {
    kind: 'stack', title: 'Round',
    cards: [{
      id: 'one', question: 'Proceed?', links: [], options: [{ label: 'Old choice' }, { label: 'New choice' }], rev: 1,
      state: 'decided', decision: { option: 0, label: 'Old choice', reply: 'Old choice', by: 'bob', at: now - 60_000 },
    }],
  });
  store.setStackDue(id, now - 55_000);
  const sent: string[] = [];
  flow.setStackSender((_id, text) => void sent.push(text));
  t.after(() => flow.setStackSender(() => {}));
  removeBob();
  for (let start = 1; start <= 2; start++) {
    recover();
    flow.resumeStackFlushes();
    t.mock.timers.tick(10_000);
    await waitTurns();
    assert.deepEqual(sent, []);
    assert.equal(store.getTask(id)!.stackDue, undefined);
    assert.equal(store.getTask(id)!.pending, 'stopped');
    assert.equal(flow.stackWaitsIn(id), true);
  }
  const rev = flow.currentStack(id)!.cards[0].rev;
  assert.equal(flow.pickCard(id, stack.id, { card: 'one', rev, option: 1, by: 'ana' }).ok, true);
  t.mock.timers.tick(10_000);
  await waitTurns();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /New choice/);
  assert.doesNotMatch(sent[0], /Old choice/);
});

function offeredBot(t: import('node:test').TestContext, routing: { manager?: string; notify?: 'team' } = {}) {
  const task = store.createTask({ prompt: 'bot', cwd: dir, model: 'opus', owner: 'bob' });
  t.after(() => drop([task.id]));
  store.updateTask(task.id, {
    status: 'working', busy: true, pending: null,
    bot: { name: 'Ops', face: '🤖', job: 'Run', budget: 0, level: 1, dir: '~/ops', since: 1, team: ['ana', 'cid'], ...routing },
  });
  assert.ok(!('error' in handoverOffer(bobCtx, task, 'ana', 'keep')));
  const taken = takeHandover(anaCtx, task);
  assert.ok('waits' in taken && taken.waits);
  return task;
}

test('a transferred side chat holds queued text through two starts and a credits wake until the recipient acts', (t) => {
  writePeople([ana, bob, cid]);
  reloadPeople();
  restoringPeople(t);
  const parent = offeredBot(t);
  const p = addProvider({ kind: 'openrouter', models: ['vendor/test'] });
  const side = store.createTask({ prompt: 'side', cwd: dir, model: 'vendor/test', provider: p.id, owner: 'bob', sideOf: parent.id });
  t.after(() => { drop([side.id]); removeProvider(p.id); });
  const at = Date.now() + 80;
  store.updateTask(side.id, {
    status: 'input', pending: 'limit', limitResetsAt: at, limitFrom: { provider: 'claude', model: 'opus', until: at },
    wakeups: { due: [{ reason: 'credits', at, provider: p.id }], tries: { credits: 1 } },
  });
  const ev = store.addEvent(side.id, { kind: 'user', by: 'person', person: 'bob', text: 'Old text', mode: 'continue' });
  new Inbox(side.id).push('Old text', [ev.id]);
  removeBob();
  store.flushTasks();
  for (let start = 1; start <= 2; start++) {
    restart(`
      mock.timers.enable({ apis: ['Date', 'setTimeout'], now: ${at - 80} });
      const side = store.getTask(${JSON.stringify(side.id)});
      runner.recover();
      runner.tick();
      mock.timers.tick(100);
      runner.tick();
      await runner.resumeOnFallback();
      await new Promise(setImmediate);
      assert.equal(side.owner, 'ana');
      assert.deepEqual(store.getEvents(side.id).filter(e => e.kind === 'user').map(e => e.text), ['Old text']);
      assert.equal(runner.isRunning(side.id), false);
      assert.deepEqual(side.unread, [{ text: 'Old text', evIds: [${JSON.stringify(ev.id)}] }]);
      assert.equal(side.pending, 'stopped');
      assert.equal(side.wakeups ?? null, null);
      assert.equal(side.limitResetsAt ?? null, null);
      assert.equal(side.limitFrom ?? null, null);
      mock.timers.reset();
      if (${start === 2}) {
        // No provider key. Observe the real turn taking the queue before it reaches the provider.
        let read = false;
        store.onChange(() => { if (side.busy && !side.unread?.length) read = true; });
        await runner.send(side.id, 'My turn', 'continue', 'person', undefined, { person: 'ana' });
        assert.ok(read, 'the recipient can start a turn with the held text');
        assert.ok(store.getEvents(side.id).some(e => e.kind === 'user' && e.person === 'ana' && e.text === 'My turn'));
      }
    `);
  }
});

test('keeping Bot question routing falls back to the recipient when the previous owner is gone', (t) => {
  writePeople([ana, bob, cid]);
  reloadPeople();
  restoringPeople(t);
  const direct = offeredBot(t);
  const managed = offeredBot(t, { manager: 'cid' });
  const team = offeredBot(t, { notify: 'team' });
  const card = store.addEvent(direct.id, { kind: 'ask', deciding: true, question: 'Proceed?', options: [], commands: [], links: [] });
  writePeople([ana, cid]);
  reloadPeople();
  recover();
  const row = store.getEvents(direct.id).find((e) => e.id === card.id);
  assert.ok(row?.kind === 'ask' && askIsOpen(row as AskEv));
  assert.equal(needsPerson(direct, 'ana'), true);
  assert.equal(needsPerson(direct, 'bob'), false);
  assert.equal(needsPerson(managed, 'cid'), true);
  assert.equal(needsPerson(managed, 'ana'), false);
  assert.equal(needsPerson(team, 'ana'), true);
  assert.equal(needsPerson(team, 'cid'), true);
  for (const task of [direct, managed, team]) {
    assert.equal(task.owner, 'ana');
    assert.deepEqual(task.bot?.team, ['cid']);
    assert.equal(needsPerson(task, 'bob'), false);
  }
});

test('an interrupted explicit retry of a transferred recording returns to Stopped without the recorder’s draft', (t) => {
  const id = acceptedChat(t);
  const ev = addPendingVoice(id, writeVoice('bob', { before: 'old draft', after: '' }));
  removeBob();
  store.flushTasks();
  const ids = `const id = ${JSON.stringify(id)}, event = ${JSON.stringify(ev.id)};`;
  restart(`
    ${ids}
    runner.recover();
    let first;
    voice._resetVoice((_wav, _lang, person, _signal, draft) => {
      first = { person, draft };
      return new Promise(() => {});
    });
    assert.equal(runner.retryVoiceMessage(id, event), null);
    assert.deepEqual(first, { person: 'ana', draft: undefined });
    assert.equal(store.getEvents(id).find(e => e.id === event).voice.state, 'pending');
  `);
  restart(`
    ${ids}
    const calls = [];
    voice._resetVoice(async (_wav, _lang, person, _signal, draft) => {
      calls.push({ person, draft });
      return '';
    });
    const row = () => store.getEvents(id).find(e => e.id === event).voice;
    runner.recover();
    await until('the interrupted retry is reconciled', () => row().state !== 'pending');
    assert.deepEqual(calls, []);
    assert.equal(row().error, voice.STOPPED);
    assert.equal(store.getTask(id).pending, 'stopped');
    assert.equal(runner.retryVoiceMessage(id, event), null);
    await until('a deliberate retry completes', () => row().state === 'empty');
    assert.deepEqual(calls, [{ person: 'ana', draft: undefined }]);
  `);
});

test('a completed idle handover only recovers the recipient’s new voice and picks after removal', (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const task = store.createTask({ prompt: 'idle', cwd: dir, model: 'opus', owner: 'bob' });
  const id = task.id;
  t.after(() => drop([id]));
  store.updateTask(id, { status: 'input', pending: 'reply' });
  const old = addPendingVoice(id, writeVoice('bob'));
  flow.changeStack(id, { title: 'Review', add: ['Old', 'New'].map((label) => ({ id: label, question: label + '?', options: [{ label }] })) });
  const stack = flow.currentStack(id)!;
  assert.ok(flow.pickCard(id, stack.id, { card: 'Old', rev: 1, option: 0, by: 'bob' }, Date.now() - 10_000).ok);
  assert.ok(!('error' in handoverOffer(bobCtx, task, 'ana')));
  const taken = takeHandover(anaCtx, task);
  assert.ok('waits' in taken && !taken.waits);
  removeBob();
  store.flushTasks();
  const fresh = writeVoice('ana');
  for (let start = 1; start <= 2; start++) {
    restart(`
      import * as flow from './server/stackflow.ts';
      const id = ${JSON.stringify(id)}, old = ${JSON.stringify(old.id)}, fresh = ${JSON.stringify(fresh)};
      const sent = [], runs = [];
      voice._resetVoice(async (_wav, _lang, person) => { runs.push(person); return ''; });
      flow.setStackSender((_id, text) => sent.push(text));
      const state = (event) => store.getEvents(id).find(e => e.id === event).voice;
      const stack = () => flow.currentStack(id);
      runner.recover();
      flow.resumeStackFlushes();
      if (${start === 1}) {
        await until('the idle scan handles the old voice', () => state(old).state !== 'pending');
        assert.deepEqual(runs, []);
        assert.deepEqual(sent, []);
        assert.equal(store.getTask(id).stackDue, undefined);
        // Only Ana's work should resume after the next restart, even though ownerFrom still names Bob.
        store.addEvent(id, { kind: 'user', text: '', by: 'person', mode: 'continue', voice: { id: fresh, seconds: 0.1, state: 'pending' } });
        assert.ok(flow.pickCard(id, stack().id, { card: 'New', rev: 1, option: 0, by: 'ana' }, Date.now() - 10_000).ok);
      } else {
        await until('the recipient’s own choice and voice', () => sent.length && store.getEvents(id).some(e => e.voice?.id === fresh && e.voice.state === 'empty'));
        assert.deepEqual(runs, ['ana']);
        assert.equal(sent.length, 1);
        assert.match(sent[0], /New/);
        assert.doesNotMatch(sent[0], /Old/);
      }
      assert.equal(state(old).error, voice.STOPPED);
      assert.equal(stack().cards[0].state, 'back');
      assert.equal(store.getTask(id).pending, 'reply');
    `);
  }
});

test('a restart never delivers the typed part of a stopped voice in an existing session', (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const { id } = store.createTask({ prompt: 'existing', cwd: dir, model: 'opus', owner: 'ana' });
  t.after(() => drop([id]));
  store.updateTask(id, { status: 'input', pending: 'reply', sessionId: 'loop-existing-session' });
  store.flushTasks();
  const ids = `const id = ${JSON.stringify(id)}, vid = ${JSON.stringify(writeVoice('bob'))};`;
  restart(`
    ${ids}
    voice._resetVoice(() => new Promise(() => {}));
    assert.ok(voice.claimVoice(vid, id));
    void runner.send(id, 'Do not replay', 'continue', 'person', undefined, { person: 'bob', voice: { id: vid, seconds: 0.1 } });
    await until('the pending voice is visible', () => store.getEvents(id).some(e => e.voice?.state === 'pending'));
    assert.equal(store.getTask(id).status, 'working');
  `);
  removeBob();
  for (let start = 1; start <= 2; start++) {
    restart(`
      ${ids}
      const task = store.getTask(id);
      let began = false;
      store.onChange(() => { if (task.busy) began = true; });
      runner.recover();
      await new Promise(setImmediate);
      const row = store.getEvents(id).find(e => e.voice?.id === vid);
      assert.equal(row.voice.error, voice.STOPPED);
      assert.equal(row.text, 'Do not replay');
      assert.equal(runner.unsentLoopMessage(task), null);
      assert.equal(began, false);
      assert.equal(task.status, 'input');
      assert.equal(task.pending, 'stopped');
      assert.equal(task.unread?.length ?? 0, 0);
      assert.equal(runner.isRunning(id), false);
    `);
  }
});

test('when the recorder leaves during recovery only the recipient’s own voice can resume', async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const task = store.createTask({ prompt: 'voice', cwd: dir, model: 'opus', owner: 'bob' });
  const id = task.id;
  t.after(() => { voice._resetVoice(); drop([id]); });
  store.updateTask(id, { status: 'input', pending: 'reply' });
  const old = addPendingVoice(id, writeVoice('bob')); // The recording alone identifies the sender.
  assert.ok(!('error' in handoverOffer(bobCtx, task, 'ana')));
  assert.ok(!('error' in takeHandover(anaCtx, task)));
  let finish!: (text: string) => void;
  const recording = new Promise<string>((resolve) => { finish = resolve; });
  const calls: (string | null)[] = [];
  voice._resetVoice(async (_wav, _lang, person) => {
    calls.push(person);
    return person === 'bob' ? recording : '';
  });
  recover();
  await until('the old voice starts while Bob is still here', () => calls.includes('bob'));
  removeBob();
  finish('Old instruction');
  const row = store.getEvents(id).find(e => e.id === old.id);
  assert.ok(row?.kind === 'user');
  await until('the old recording settles', () => row.voice?.state !== 'pending');
  assert.equal(row.voice?.error, voice.STOPPED);
  assert.equal(row.text, '');
  assert.equal(task.pending, 'reply');
  assert.equal(isRunning(id), false);
  const fresh = addPendingVoice(id, writeVoice('ana'));
  store.flushTasks();
  restart(`
    const id = ${JSON.stringify(id)}, calls = [];
    voice._resetVoice(async (_wav, _lang, person) => { calls.push(person); return ''; });
    runner.recover();
    const row = event => store.getEvents(id).find(e => e.id === event);
    await until('the new recording resumes', () => row(${JSON.stringify(fresh.id)}).voice.state === 'empty');
    assert.deepEqual(calls, ['ana']);
    assert.equal(row(${JSON.stringify(old.id)}).voice.error, voice.STOPPED);
    assert.equal(store.getTask(id).pending, 'reply');
  `);
});

test('a voice still transcribing in a live shared chat stops when its sender leaves', async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const task = store.createTask({ prompt: 'live', cwd: dir, model: 'opus', owner: 'ana' });
  t.after(() => { voice._resetVoice(); drop([task.id]); });
  store.updateTask(task.id, { status: 'input', pending: 'reply', sessionId: 'existing-session' });
  voice._resetVoice(async () => {
    await nextTurn();
    removeBob();
    return 'Do not deliver';
  });
  await send(task.id, 'Old text', 'continue', 'person', undefined, { person: 'bob', voice: { id: writeVoice('bob'), seconds: 0.1 } });
  const row = store.getEvents(task.id).find(e => e.kind === 'user');
  assert.ok(row?.kind === 'user');
  assert.equal(row.text, 'Old text');
  assert.equal(row.voice?.error, voice.STOPPED);
  assert.equal(task.status, 'input');
  assert.equal(task.pending, 'reply');
  assert.equal(task.unread?.length ?? 0, 0);
});

test('when a picker leaves before the timer fires only the remaining person’s choices go out', async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const task = store.createTask({ prompt: 'picks', cwd: dir, model: 'opus', owner: 'bob' });
  const id = task.id;
  const sent: string[] = [];
  flow.setStackSender((_id, text) => void sent.push(text));
  t.after(() => { t.mock.timers.reset(); flow.setStackSender(() => {}); drop([id]); });
  store.updateTask(id, { status: 'input', pending: 'reply' });
  flow.changeStack(id, { title: 'Review', add: ['Old', 'New'].map(label => ({ id: label, question: label + '?', options: [{ label }] })) });
  const stack = () => flow.currentStack(id)!;
  assert.ok(flow.pickCard(id, stack().id, { card: 'Old', rev: 1, option: 0, by: 'bob' }).ok);
  assert.ok(!('error' in handoverOffer(bobCtx, task, 'ana')));
  assert.ok(!('error' in takeHandover(anaCtx, task)));
  assert.ok(flow.pickCard(id, stack().id, { card: 'New', rev: 1, option: 0, by: 'ana' }).ok);
  for (let start = 1; start <= 2; start++) {
    recover();
    flow.resumeStackFlushes();
    if (start === 1) removeBob();
    t.mock.timers.tick(10_000);
    await waitTurns();
    assert.equal(sent.length, 1);
    assert.match(sent[0], /New/);
    assert.doesNotMatch(sent[0], /Old/);
    assert.equal(stack().cards[0].state, 'back');
    assert.equal(stack().cards[0].decision, undefined);
    assert.equal(stack().cards[1].decision?.sent, true);
    assert.equal(task.stackDue, undefined);
  }
});

test("recovery drops an accepted handover if the recipient is gone too", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => drop([bobs]));
  const queued = store.addEvent(bobs, { kind: 'user', text: 'old queued', by: 'person', mode: 'continue', queued: true, sendingNow: true });
  store.updateTask(bobs, {
    status: 'working',
    busy: true,
    pending: null,
    sessionId: 'session-1',
    queue: [{ text: 'old queued', mode: 'continue', evIds: [queued.id] }],
    ownerOffer: { from: 'bob', to: 'ana', at: Date.now(), taken: true },
  } as never);
  writePeople([cid]);
  reloadPeople();
  recover();
  tick();
  await waitTurns(2);
  const got = store.getTask(bobs)!;
  assert.equal(got.owner, 'bob');
  assert.equal(got.busy, false);
  assert.equal(got.ownerOffer, null);
  assert.equal(got.sessionId, 'session-1');
  assert.deepEqual(notRead(got, [], undefined), [], 'the kept chat has no orphan Queued row either');
});

test("recovery moves busy and archived side chats with their parent in the same pass", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const parent = store.createTask({ prompt: 'parent', cwd: path.join(dir, 'home', 'td-bob'), model: 'opus', owner: 'bob' });
  const busySide = store.createTask({ prompt: 'side', cwd: parent.cwd, model: 'opus', owner: 'bob', sideOf: parent.id });
  const idleSide = store.createTask({ prompt: 'idle side', cwd: parent.cwd, model: 'opus', owner: 'bob', sideOf: parent.id });
  const archivedSide = store.createTask({ prompt: 'old side', cwd: parent.cwd, model: 'opus', owner: 'bob', sideOf: parent.id });
  t.after(() => drop([parent.id, busySide.id, idleSide.id, archivedSide.id]));
  store.updateTask(parent.id, { status: 'working', busy: true, pending: null, sessionId: 'p1', queue: [] } as never);
  store.updateTask(busySide.id, { status: 'working', busy: true, pending: null, sessionId: 's1', queue: [] } as never);
  store.updateTask(idleSide.id, {
    status: 'working', busy: false, pending: null, sessionId: 's3',
    wakeups: { due: [{ reason: 'retry', at: Date.now() + 60_000 }] },
  });
  store.updateTask(archivedSide.id, { status: 'archived', busy: false, pending: null, sessionId: 's2' } as never);
  assert.ok(!('error' in handoverOffer(bobCtx, store.getTask(parent.id)!, 'ana')));
  assert.ok(!('error' in takeHandover(anaCtx, store.getTask(parent.id)!)));
  writePeople([ana]);
  reloadPeople();
  recover();
  tick();
  await waitTurns(2);
  for (const id of [parent.id, busySide.id, idleSide.id]) {
    const got = store.getTask(id)!;
    assert.equal(got.owner, 'ana', id);
    assert.equal(got.busy, false, id);
    assert.equal(got.ownerOffer, null, id);
    assert.equal(got.status, 'input', id);
    assert.equal(got.pending, 'stopped', id);
    assert.equal(viewOf(got), 'input', id);
  }
  assert.ok(!store.getTask(idleSide.id)!.wakeups?.due?.length);
  assert.equal(store.getTask(archivedSide.id)!.owner, 'ana');
  assert.equal(store.getTask(archivedSide.id)!.status, 'archived', 'an archived side chat stays archived');
});

test("recovery moves a Bot's busy child task with the Bot in the same pass", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const parent = store.createTask({ prompt: 'bot', cwd: path.join(dir, 'home', 'td-bob'), model: 'opus', owner: 'bob' });
  const child = store.createTask({ prompt: 'child', cwd: parent.cwd, model: 'opus', owner: 'bob', createdBy: { kind: 'agent', taskId: parent.id } });
  t.after(() => drop([parent.id, child.id]));
  store.updateTask(parent.id, {
    status: 'working',
    busy: true,
    pending: null,
    sessionId: 'b1',
    queue: [],
    bot: { name: 'Ops', face: '🤖', job: 'Run', budget: 0, level: 1, dir: '~/.taskdesk/bots/ops', since: 1, spends: [], team: ['ana'] },
  } as never);
  store.updateTask(child.id, { status: 'working', busy: true, pending: null, sessionId: 'c1', queue: [] } as never);
  assert.ok(!('error' in handoverOffer(bobCtx, store.getTask(parent.id)!, 'ana')));
  assert.ok(!('error' in takeHandover(anaCtx, store.getTask(parent.id)!)));
  writePeople([ana]);
  reloadPeople();
  recover();
  tick();
  await waitTurns(2);
  for (const id of [parent.id, child.id]) {
    const got = store.getTask(id)!;
    assert.equal(got.owner, 'ana', id);
    assert.equal(got.busy, false, id);
    assert.equal(got.ownerOffer, null, id);
    assert.equal(got.status, 'input', id);
    assert.equal(got.pending, 'stopped', id);
    assert.equal(viewOf(got), 'input', id);
  }
});

test("a gate that removes its owner during the check writes no state and starts no run", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => drop([bobs]));
  const job = { id: 'j1', cron: '0 9 * * *', prompt: 'report', gate: 'true', nextRunAt: 0 };
  store.updateTask(bobs, { status: 'input', pending: null, workflow: { jobs: [job] } } as never);
  let launches = 0;
  await gated(
    store.getTask(bobs)!,
    job as never,
    async () => {
      writePeople([ana]);
      reloadPeople();
      return { code: 0, out: '', err: '', timedOut: false };
    },
    () => void launches++,
  );
  const got = store.getTask(bobs)!;
  const run = got.workflow!.jobs[0];
  assert.equal(launches, 0);
  assert.deepEqual(run.tally ?? null, null);
  assert.equal(run.lastCheckAt ?? null, null);
  assert.equal(run.lastRunAt ?? null, null);
});

test("ranking skips a removed owner during an earlier model call and still ranks later active people", async (t) => {
  writePeople([ana, bob, cid]);
  reloadPeople();
  restoringPeople(t);
  saveSettings({ smartOrder: true }, 'ana');
  const cTask = store.createTask({ prompt: 'c', cwd: dir, model: 'opus', owner: 'cid' }).id;
  const bTask = store.createTask({ prompt: 'b', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const a1 = store.createTask({ prompt: 'a1', cwd: dir, model: 'opus', owner: 'ana' }).id;
  const a2 = store.createTask({ prompt: 'a2', cwd: dir, model: 'opus', owner: 'ana' }).id;
  t.after(() => {
    saveSettings({ smartOrder: false }, 'ana');
    drop([cTask, bTask, a1, a2]);
  });
  for (const id of [cTask, bTask, a1, a2]) store.updateTask(id, { status: 'input', pending: 'reply' } as never);
  store.updateTask(cTask, { rank: 7 } as never);
  store.updateTask(bTask, { rank: 5 } as never);
  let started!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((r) => (started = r));
  const pending = new Promise<void>((r) => (release = r));
  const ranking = rankTick(async (_system, _prompt, task) => {
    if (task?.owner === 'ana') {
      started();
      await pending;
      return `${a1}\n${a2}`;
    }
    return '';
  });
  await entered;
  writePeople([ana, cid]);
  reloadPeople();
  release();
  await ranking;
  assert.equal(store.getTask(a1)!.rank, 1);
  assert.equal(store.getTask(a2)!.rank, 2);
  assert.equal(store.getTask(bTask)!.rank, 5, 'the removed owner’s chat keeps its old metadata');
  assert.equal(store.getTask(cTask)!.rank, null, 'a later active person is still handled');
});

test("ranking does not apply ranks when the owner is removed during their own model call", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  saveSettings({ smartOrder: true }, 'ana');
  const a1 = store.createTask({ prompt: 'a1', cwd: dir, model: 'opus', owner: 'ana' }).id;
  const a2 = store.createTask({ prompt: 'a2', cwd: dir, model: 'opus', owner: 'ana' }).id;
  for (const id of [a1, a2]) store.updateTask(id, { status: 'input', pending: 'reply' } as never);
  t.after(() => {
    writePeople([ana, bob]);
    reloadPeople();
    saveSettings({ smartOrder: false }, 'ana');
    drop([a1, a2]);
    writePeople([ana]);
    reloadPeople();
  });
  let started!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((r) => (started = r));
  const pending = new Promise<void>((r) => (release = r));
  const ranking = rankTick(async () => {
    started();
    await pending;
    return `${a1}\n${a2}`;
  });
  await entered;
  writePeople([bob]);
  reloadPeople();
  release();
  await ranking;
  assert.equal(store.getTask(a1)!.rank ?? null, null);
  assert.equal(store.getTask(a2)!.rank ?? null, null);
});

test("a stack pick timer armed before removal does not send or clear the saved due time", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  t.after(() => t.mock.timers.reset());
  writePeople([ana, bob]);
  reloadPeople();
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const archived = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => {
    drop([bobs, archived]);
    writePeople([ana]);
    reloadPeople();
  });
  store.addEvent(bobs, {
    kind: 'stack',
    title: 'Round',
    cards: [{
      id: 'pr-1',
      question: 'Merge?',
      links: [],
      options: [{ label: 'Merge' }],
      rev: 1,
      state: 'decided',
      decision: { option: 0, label: 'Merge', reply: 'Merge', by: 'bob', at: now - 60_000 },
    }],
  } as never);
  const dueAt = now - 55_000;
  const sent: string[] = [];
  flow.setStackSender((taskId) => void sent.push(taskId));
  t.after(() => flow.setStackSender(() => {}));
  flow.scheduleFlush(bobs);
  store.addEvent(archived, {
    kind: 'stack',
    title: 'Old round',
    cards: [{ id: 'old-1', question: 'Old?', links: [], options: [{ label: 'Yes' }], rev: 1, state: 'open' }],
  } as never);
  store.updateTask(archived, { status: 'archived', stackDue: now - 1000 } as never);
  writePeople([ana]);
  reloadPeople();
  t.mock.timers.tick(0);
  await waitTurns(2);
  assert.deepEqual(sent, []);
  assert.equal(flow.currentStack(bobs)!.cards[0]!.decision?.sent ?? false, false);
  assert.equal(store.getTask(bobs)!.stackDue, dueAt);
  await flow.flushStacks(archived, now);
  assert.equal(store.getTask(archived)!.stackDue, now - 1000, 'a removed person’s archived chat keeps its metadata');
});

test("a removed person's untitled job is not named; removal during naming leaves it untitled", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const job = () => ({ id: 'j1', cron: '0 9 * * *', prompt: 'Check the status page', paused: Date.now(), nextRunAt: Date.now() + 3_600_000, fresh: true });
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  const anas = store.createTask({ prompt: 'y', cwd: dir, model: 'opus', owner: 'ana' }).id;
  t.after(() => drop([bobs, anas]));
  store.updateTask(bobs, { workflow: { jobs: [job()] } } as never);
  writePeople([ana]);
  reloadPeople();
  let asks = 0;
  await nameJobs(bobs, async () => {
    asks++;
    return 'Check status';
  });
  assert.equal(asks, 0, 'no small-model call for a removed owner');
  assert.equal(store.getTask(bobs)!.workflow!.jobs[0].title, undefined);

  writePeople([ana, bob]);
  reloadPeople();
  store.updateTask(anas, { workflow: { jobs: [job()] } } as never);
  let release!: (s: string) => void;
  let started = false;
  const asking = nameJobs(anas, async () => {
    started = true;
    return new Promise<string>((r) => (release = r));
  });
  await until('the small model is asked', () => started);
  writePeople([bob]);
  reloadPeople();
  release('Check status');
  await asking;
  assert.equal(store.getTask(anas)!.workflow!.jobs[0].title, undefined);
});

test("a removed person's idle pending voice is not transcribed or delivered", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  store.updateTask(bobs, { status: 'input', pending: null } as never);
  const vid = writeVoice('bob');
  const ev = addPendingVoice(bobs, vid);
  let runs = 0;
  voice._resetVoice(async () => {
    runs++;
    return 'Hello from voice';
  });
  t.after(() => {
    voice._resetVoice();
    drop([bobs]);
  });
  recover();
  writePeople([ana]);
  reloadPeople();
  await waitTurns(4);
  assert.equal(runs, 0);
  const got = store.getEvents(bobs).find((e) => e.id === ev.id);
  assert.equal(got?.kind === 'user' ? got.voice?.state : null, 'pending');
  assert.ok(!store.getEvents(bobs).some((e) => e.kind === 'error'));
});

test("removal during transcription stops a pending voice before it patches or delivers", async (t) => {
  writePeople([ana, bob]);
  reloadPeople();
  restoringPeople(t);
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  store.updateTask(bobs, { status: 'input', pending: null } as never);
  const vid = writeVoice('bob');
  const ev = addPendingVoice(bobs, vid);
  let release!: (s: string) => void;
  let runs = 0;
  const result = new Promise<string>((r) => (release = r));
  voice._resetVoice(async () => {
    runs++;
    return result;
  });
  t.after(() => {
    release('cleanup');
    voice._resetVoice();
    drop([bobs]);
  });
  recover();
  await until('the voice transcription starts', () => runs > 0);
  writePeople([ana]);
  reloadPeople();
  release('Hello from voice');
  await until('the transcription is saved', () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'voice', `${vid}.json`), 'utf8')).state === 'done';
    } catch {
      return false;
    }
  });
  await waitTurns(2);
  const got = store.getEvents(bobs).find((e) => e.id === ev.id);
  assert.equal(got?.kind === 'user' ? got.voice?.state : null, 'pending');
  assert.equal(store.getEvents(bobs).filter((e) => e.id !== ev.id).length, 0);
});

test("approval clicks and expiries do not change a removed person's card", (t) => {
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  t.after(() => drop([bobs]));
  const ask = store.addEvent(bobs, {
    kind: 'ask',
    question: 'Approve the release',
    options: [],
    links: [],
    commands: [],
    approval: { url: 'https://guard.example.com/', label: 'Release', check: 'https://guard.example.com/check' },
  } as never);
  const clicked = ask as Extract<typeof ask, { kind: 'ask' }> & { approval: { url: string; label: string; check: string } };
  assert.equal(store.getEvents(bobs).length, 1);
  approvalDeps.approved(bobs, clicked);
  approvalDeps.expired(bobs, clicked);
  const after = store.getEvents(bobs);
  assert.equal(after.length, 1, 'no activity or answer was written');
  const got = after[0].kind === 'ask' ? after[0].approval : undefined;
  assert.equal(got?.done, undefined);
  assert.equal(got?.expired, undefined);
});
