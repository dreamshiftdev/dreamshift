// The list of Dreamshift's own session ids (store.ts ownSessionIds, own-sessions.json): a read that fails for any
// reason but a missing file must not empty it, or the next saved id writes over the whole list (#9132).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ownsessions-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
const file = path.join(data, 'own-sessions.json');
fs.writeFileSync(file, JSON.stringify(['old-1', 'old-2']));

const store = await import('./store.ts');

test('a failed read keeps the list, and the id saved meanwhile is added once it reads again', () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  const read = fs.readFileSync;
  const stub = mock.method(fs, 'readFileSync', (p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (p === file) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    return (read as (...a: unknown[]) => unknown)(p, ...rest);
  });
  store.updateTask(t.id, { sessionId: 'new-1' });
  assert.deepEqual(JSON.parse(read(file, 'utf8')), ['old-1', 'old-2'], 'file untouched while it cannot be read');
  assert.ok(store.ownSessionIds().has('new-1'), 'the new id still counts as own');
  stub.mock.restore();

  assert.deepEqual([...store.ownSessionIds()].sort(), ['new-1', 'old-1', 'old-2']);
  assert.deepEqual(JSON.parse(read(file, 'utf8')), ['old-1', 'old-2', 'new-1']);
});
