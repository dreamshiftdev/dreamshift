// Overlap persistence is advisory: a failed write of data/overlap.json must not abort the start of a turn (or task
// creation through linkPeers). startNoteFor() runs inside runTurn before driveTurn's try/catch; an exception there left
// the task busy/working forever and became an unhandled rejection. Names/notes stay in memory and saving retries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-overlapsave-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const overlap = await import('./overlap.ts');

test('a failed overlap.json write does not throw out of startNoteFor and still gives the note', () => {
  const a = store.createTask({ prompt: 'Build the importer', cwd: dir, model: 'opus', title: 'Build the importer' });
  const b = store.createTask({ prompt: 'Build the exporter', cwd: dir, model: 'opus', title: 'Build the exporter' });
  // The temp file path is a directory, so writeFileSync/renameSync of overlap.json fails (EISDIR/ENOTDIR).
  const blocker = path.join(data, 'overlap.json.tmp');
  fs.mkdirSync(blocker, { recursive: true });
  let note = '';
  try {
    assert.doesNotThrow(() => {
      note = overlap.startNoteFor(store.getTask(b.id)!, Date.now());
    }, 'a failed overlap save must not escape into turn start');
    assert.match(note, /other work in progress/, 'the start note is still returned');
    assert.match(note, new RegExp(a.id), 'and names the other active chat');
    assert.equal(fs.existsSync(path.join(data, 'overlap.json')), false);
    // Linking another pair must not throw either.
    const c = store.createTask({ prompt: 'Third chat', cwd: dir, model: 'opus', title: 'Third chat' });
    assert.doesNotThrow(() => overlap.linkPeers(a.id, c.id, Date.now()));
    // Once the obstruction is gone, a later save persists the names held in memory.
    fs.rmdirSync(blocker);
    overlap.linkPeers(b.id, c.id, Date.now());
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'overlap.json'), 'utf8')) as { named?: Record<string, string[]> };
    assert.ok(saved.named?.[a.id]?.includes(c.id), 'the names kept in memory are saved when writing works again');
  } finally {
    fs.rmSync(blocker, { recursive: true, force: true });
    overlap.resetOverlap();
  }
});
