// An isolated desktop instance and a Claude Code that stays alive until Stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-local-placement-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MODE = 'mac';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'claude');
const log = path.join(dir, 'starts');
fs.writeFileSync(process.env.TASKDESK_CLAUDE, `#!/bin/sh
echo "$$" >> '${log}'
exec cat > /dev/null
`, { mode: 0o755 });
const starts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
const store = await import('./store.ts');
const runner = await import('./runner.ts');
const { placementDeps, localTaskLimit, localRoom } = await import('./placement.ts');
const { macMemory, systemStatus, localLoad } = await import('./system.ts');
const { botFrom } = await import('./bots.ts');
const newTask = () => store.createTask({ prompt: 'Check the notes', cwd: dir, model: 'opus' });
const say = (id: string, text = 'Check the notes') => runner.send(id, text, 'continue');
const active = () => store.listTasks().filter((t) => runner.isRunning(t.id)).length;
test.beforeEach(() => { placementDeps.localLoad = () => null; });
test.afterEach(async () => {
  for (const t of store.listTasks()) runner.stop(t.id);
  await until('sessions stopped', () => !active());
  delete process.env.TASKDESK_LOCAL_TASKS;
});

test('five simultaneous starts share three slots, live messages go through and each release admits just one turn', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '3';
  const tasks = Array.from({ length: 5 }, newTask);
  const [first, , , fourth, fifth] = tasks;
  const before = starts();
  for (const t of tasks) void say(t.id);
  await until('three agent processes', () => starts() - before >= 3);
  assert.equal(active(), 3);
  assert.deepEqual(tasks.map((t) => !!t.placeWait), [false, false, false, true, true]);
  await say(first.id, 'One more thing');
  assert.ok(!first.placeWait);
  await say(fourth.id, 'Do this too');
  assert.equal(fourth.placeWait?.text, 'Check the notes\n\nDo this too');
  assert.equal(fourth.placeWait?.evIds?.length, 2);
  await runner.retryPlaceWaits();
  assert.equal(starts() - before, 3);
  runner.stop(first.id);
  await until('first stopped', () => !runner.isRunning(first.id));
  await runner.retryPlaceWaits();
  await until('fourth started', () => starts() - before === 4);
  assert.ok(runner.isRunning(fourth.id));
  assert.ok(fifth.placeWait);
  runner.stop(fifth.id);
  await runner.retryPlaceWaits();
  assert.ok(!fifth.placeWait);
  assert.equal(starts() - before, 4);
});

test('the local limit is opt-in and ignores invalid values', async () => {
  for (const raw of [undefined, '', '0', '-1', '1.5', '3x', '1e2', '1000']) {
    assert.equal(localTaskLimit({ TASKDESK_LOCAL_TASKS: raw }), null);
  }
  assert.equal(localTaskLimit({ TASKDESK_LOCAL_TASKS: ' 3 ' }), 3);
  assert.equal(localTaskLimit({ TASKDESK_LOCAL_TASKS: '999' }), 999);
  placementDeps.localLoad = () => ({ cpuAvg: 99, memoryPressure: true });
  delete process.env.TASKDESK_LOCAL_TASKS;
  const t = newTask();
  assert.equal(await runner.placeDecision(t, ''), null);
  process.env.TASKDESK_LOCAL_TASKS = '1';
  assert.equal(await runner.placeDecision({ ...t, place: 'remote' }, ''), null);
});

test('without opting in, five tasks still start even under pressure', async () => {
  delete process.env.TASKDESK_LOCAL_TASKS;
  placementDeps.localLoad = () => ({ cpuAvg: 99, memoryPressure: true });
  const before = starts();
  for (let i = 0; i < 5; i++) void say(newTask().id);
  await until('all five started', () => starts() === before + 5);
  assert.equal(active(), 5);
});

test('macOS pressure wins over the used percentage, CPU needs a full minute and the task cap always applies', async () => {
  const initial = await systemStatus();
  assert.equal(localLoad()?.cpuAvg, undefined);
  assert.equal(localLoad()?.memoryPressure, initial.memoryPressure);
  const room = (output: string) => localRoom(0, 3, { cpuAvg: 79, ...macMemory(output, 1024) });
  assert.equal(room('2\n1\n'), null);
  assert.equal(room('2\n'), null);
  assert.match(room('90\n2\n')!, /memory pressure/);
  assert.match(room('90\n4\n')!, /memory pressure/);
  assert.match(localRoom(0, 3, { cpuAvg: 80 })!, /CPU/);
  assert.equal(localRoom(2, 3, null), null);
  assert.match(localRoom(3, 3, null)!, /3 of 3/);
});

test('Start now during a retry wins once, and a cancelled wait cannot start', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '1';
  placementDeps.localLoad = () => ({ cpuAvg: 5, memoryPressure: true });
  const a = newTask(), b = newTask();
  await Promise.all([say(a.id), say(b.id)]);
  assert.match(a.placeWait!.reason, /memory pressure/);
  assert.ok(!store.getEvents(a.id).some((e) => e.kind === 'status' && /server/.test(e.text)));
  const before = starts();
  const retry = runner.retryPlaceWaits();
  assert.equal(runner.startHeld(a.id), true);
  assert.equal(runner.startHeld(a.id), false);
  runner.stop(b.id);
  await retry;
  await until('one forced start', () => starts() === before + 1);
  assert.equal(active(), 1);
  assert.ok(!b.placeWait);
  assert.equal(b.pending, 'stopped');
});

const due = (bot = false, gate?: string) => {
  const t = newTask();
  const b = bot ? botFrom({ name: 'Notes', job: 'Check notes' }, null, t.id) : null;
  if (b && 'error' in b) throw new Error(b.error);
  store.updateTask(t.id, { status: 'input', pending: 'done', ...(b && { bot: b }), workflow: { jobs: [
    { id: 'daily', nextRunAt: Date.now() - 1000, cron: '0 9 * * *', prompt: 'Check notes', gate },
  ] } });
  return t;
};

test('scheduled work shares a slot with people, a Bot stays due and starts fresh only after admission', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '1';
  const bot = due(true);
  const job = due();
  const before = starts();
  const when = bot.workflow!.jobs[0].nextRunAt;
  runner.tick();
  runner.tick();
  assert.equal(bot.placeWait?.jobId, 'daily');
  assert.equal(bot.workflow!.jobs[0].nextRunAt, when);
  assert.ok(!bot.workflow!.jobs[0].lastRunAt && !bot.workflow!.jobs[0].tally && !bot.freshRun);
  assert.equal(job.workflow!.jobs[0].tally?.runs, 1);
  const person = newTask();
  await say(person.id);
  assert.ok(person.placeWait);
  await until('first routine launched', () => starts() === before + 1);
  runner.stop(job.id);
  await until('first routine ended', () => !runner.isRunning(job.id));
  await runner.retryPlaceWaits();
  await until('Bot launched', () => starts() === before + 2);
  assert.equal(store.getTask(bot.id)?.workflow?.jobs[0].tally?.runs, 1);
  assert.ok(bot.workflow!.jobs[0].nextRunAt > Date.now());
  assert.equal(store.getTask(bot.id)?.freshRun?.jobId, 'daily');
  assert.ok(person.placeWait);
});

test('a gate waits too, runs only once, and a paused or removed routine is never launched', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '1';
  placementDeps.localLoad = () => ({ cpuAvg: 95 });
  const paused = due();
  const removed = due();
  const gated = due(false, 'exit 1');
  const before = starts();
  runner.tick();
  assert.ok(gated.placeWait && removed.placeWait && paused.placeWait);
  assert.ok(!gated.workflow!.jobs[0].lastCheckAt);
  store.updateTask(paused.id, { workflow: { jobs: [{ ...paused.workflow!.jobs[0], paused: Date.now() }] } });
  store.updateTask(removed.id, { workflow: { jobs: [] } });
  await runner.retryPlaceWaits();
  assert.ok(!paused.placeWait && !removed.placeWait);
  assert.ok(gated.placeWait);
  placementDeps.localLoad = () => null;
  await runner.retryPlaceWaits();
  runner.tick();
  await until('gate checked', () => gated.workflow!.jobs[0].lastCheckAt);
  assert.equal(gated.workflow!.jobs[0].tally?.checks, 1);
  assert.equal(gated.workflow!.jobs[0].tally?.runs, 0);
  assert.equal(starts(), before);
});

test('a direct Bot wake keeps its sender and a saved turn drains when the limit is removed', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '2';
  placementDeps.localLoad = () => ({ cpuAvg: 96 });
  const t = due(true);
  await runner.send(t.id, 'New mail', 'continue', 'system');
  const saved = t.placeWait!;
  assert.equal(saved.by, 'system');
  assert.equal(saved.text, 'New mail');
  runner.dropHeld(t.id);
  store.updateTask(t.id, { placeWait: saved });
  delete process.env.TASKDESK_LOCAL_TASKS;
  const before = starts();
  await runner.retryPlaceWaits();
  await until('saved turn resumed', () => starts() === before + 1);
  assert.ok(!t.placeWait);
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'user').length, 1);
});

test('a person can take priority over a queued routine without sending an empty prompt or losing the due time', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '1';
  placementDeps.localLoad = () => ({ cpuAvg: 99 });
  const t = due();
  const when = t.workflow!.jobs[0].nextRunAt;
  runner.tick();
  assert.equal(t.placeWait?.jobId, 'daily');
  await say(t.id, 'Check this first');
  assert.equal(t.placeWait?.text, 'Check this first');
  assert.equal(t.placeWait?.jobId, undefined);
  runner.tick();
  assert.equal(t.workflow!.jobs[0].nextRunAt, when);
  assert.ok(!t.workflow!.jobs[0].lastRunAt);
});

test('Start now on a waiting routine still checks its gate, and Stop cancels a second routine', async () => {
  process.env.TASKDESK_LOCAL_TASKS = '1';
  placementDeps.localLoad = () => ({ cpuAvg: 100 });
  const a = due(false, 'exit 1');
  const b = due();
  const before = starts();
  runner.tick();
  assert.equal(runner.startHeld(a.id), true);
  assert.equal(runner.startHeld(a.id), false);
  runner.stop(b.id);
  placementDeps.localLoad = () => null;
  await runner.retryPlaceWaits();
  runner.tick();
  await until('forced check finished', () => a.workflow!.jobs[0].lastCheckAt);
  assert.equal(a.workflow!.jobs[0].tally?.checks, 1);
  assert.equal(b.pending, 'stopped');
  assert.ok(!b.placeWait && !b.workflow!.jobs[0].lastRunAt);
  assert.equal(starts(), before);
});
