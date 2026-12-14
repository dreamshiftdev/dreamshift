// A care log that cannot be written (#3125): startRepairs runs in tick()'s 30 s timer, where a throw ends the service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-carewrite-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { startRepairs } = await import('./runner.ts');
const care = await import('./care.ts');

test('a repair whose care file cannot be written does not throw, and the others still go on', () => {
  const folder = path.join(process.env.TASKDESK_DATA!, 'care');
  fs.mkdirSync(folder, { recursive: true });
  // Both repairs are for a task that is gone, so startRepairs drops them, which writes the care file.
  const queued = (id: string) => ({ failures: [{ id, task: 'deadbeef', kind: 'run-failed', text: 'x', at: Date.now(), repair: { state: 'queued', at: Date.now() } }], repairs: {} });
  fs.writeFileSync(path.join(folder, '_.json'), JSON.stringify(queued('f1')));
  fs.writeFileSync(path.join(folder, 'bob.json'), JSON.stringify(queued('f2')));
  fs.mkdirSync(path.join(folder, '_.json.tmp')); // the write fails, as on a full disk

  assert.doesNotThrow(() => startRepairs());
  assert.equal(care.loadCare(null).failures[0].repair?.state, 'queued', 'not written: still queued for the next tick');
  assert.equal(care.loadCare('bob').failures[0].repair?.state, 'dropped');
  fs.rmSync(dir, { recursive: true, force: true });
});
