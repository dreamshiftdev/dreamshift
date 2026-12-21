// Stop on a task that waited for the person's Mac and has moved under Needs you (status input / pending error, macWait
// still set) must end that wait: otherwise reconnecting the Mac (onMacReady -> resumeAfterMac) or the failover timer
// starts a continue turn after the person pressed Stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stopmacwait-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_MAC_FAILOVER = '0';

const store = await import('./store.ts');
const runner = await import('./runner.ts');

test('Stop clears macWait and marks a Needs-you Mac wait as stopped', () => {
  const t = store.createTask({ prompt: 'Build on the Mac', cwd: dir, model: 'opus', title: 'Mac wait' });
  store.updateTask(t.id, { place: 'my-mac', status: 'input', pending: 'error', macWait: Date.now() });
  runner.stop(t.id);
  const now = store.getTask(t.id)!;
  assert.equal(now.macWait ?? null, null, 'the Mac wait is ended');
  assert.deepEqual([now.status, now.pending], ['input', 'stopped'], 'shown as Stopped, not Turn failed');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'stop' && e.text === 'Stopped'));
  // A later Mac failover check or reconnect does nothing now: no macWait and pending stopped.
  runner.macFailover(t.id);
  const after = store.getTask(t.id)!;
  assert.equal(after.macWait ?? null, null);
  assert.deepEqual([after.status, after.pending], ['input', 'stopped']);
});
