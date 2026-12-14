// A PreToolUse hook of the own agent loop that leaves a background process on its stdout/stderr must not hold the
// tool call: the hook is done when its own process exits (plus a short drain), and Stop ends it too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';
import { runHook } from './loophooks.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loophooks-'));
const payload = { tool_name: 'Bash', tool_input: { command: 'ls' } };
const hook = (command: string, timeoutMs = 600_000) => ({ command, timeoutMs, source: 'test' });

function settle<T>(p: Promise<T>) {
  const s: { done: boolean; value?: T } = { done: false };
  void p.then((v) => Object.assign(s, { done: true, value: v }));
  return s;
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The process id a hook wrote of its background child, once it is there. */
const childPid = (file: string) => until('the hook to start its child', () => fs.existsSync(file) && Number(fs.readFileSync(file, 'utf8')));

test('a hook that exits but leaves a background child on its pipes is done', async () => {
  const s = settle(runHook(hook('sleep 30 & exit 0'), payload, { cwd: dir }));
  await until('runHook to settle while the background child still runs', () => s.done, 15_000);
  assert.equal(s.value, null);
});

test('a refusal from a hook with a background child still counts', async () => {
  const s = settle(runHook(hook('sleep 30 & echo no >&2; exit 2'), payload, { cwd: dir }));
  await until('runHook to settle while the background child still runs', () => s.done, 15_000);
  assert.deepEqual(s.value, { block: 'no' });
});

test('Stop ends a hook together with its background child', async () => {
  const pidFile = path.join(dir, 'stopped.pid');
  const ac = new AbortController();
  const s = settle(runHook(hook(`sleep 30 & echo $! > '${pidFile}'; wait`), payload, { cwd: dir, signal: ac.signal }));
  const pid = await childPid(pidFile);
  ac.abort();
  await until('runHook to settle after Stop', () => s.done, 15_000);
  assert.equal(s.value, null);
  await until('the background child to be gone', () => !alive(pid));
});

test('the timeout ends a hook together with its background child', async () => {
  const pidFile = path.join(dir, 'timedout.pid');
  const s = settle(runHook(hook(`sleep 30 & echo $! > '${pidFile}'; wait`, 1000), payload, { cwd: dir }));
  const pid = await childPid(pidFile);
  await until('runHook to settle after the timeout', () => s.done, 15_000);
  assert.equal(s.value, null);
  await until('the background child to be gone', () => !alive(pid));
});
