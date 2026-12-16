// recover() after a restart: each open chat's file is read once, also when the loaded lists are over EVENTS_BUDGET (a
// busy server), and a voice message whose transcript was not ready when the service stopped still goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-recoverreads-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// Every list but the one in use leaves memory at once, as on a server whose open chats hold more than the budget.
process.env.TASKDESK_EVENTS_BUDGET_MB = '0.000001';

// What the last process left: chats waiting for the person (done, a question, an error) and an archived one, written
// before the store loads.
const now = Date.now();
const task = (id: string, pending: 'done' | 'ask' | 'error' | null) => ({
  id, title: id, prompt: 'p', cwd: dir, model: 'm', status: pending ? 'input' : 'archived', busy: false, pending,
  sessionId: `session-${id}`, autoTurns: 0, costUsd: 0, createdAt: now - 60_000, updatedAt: now - 60_000, queue: [], lastMode: 'continue',
  ...(pending ? {} : { archivedAt: now - 60_000 }),
});
const ids = ['open-a', 'open-b', 'open-c', 'open-d'];
fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify([task('open-a', 'done'), task('open-b', 'done'), task('open-c', 'ask'), task('open-d', 'error'), task('old', null)]));

const store = await import('./store.ts');
const voice = await import('./voice.ts');
const { recover } = await import('./runner.ts');
const { previewOf } = await import('./push.ts');

/** A 16 kHz mono 16-bit WAV of one second of silence. */
function wav(): Buffer {
  const b = Buffer.alloc(44 + 32000);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 32000, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(32000, 40);
  return b;
}

test('recover reads each open chat once, resumes a voice message left pending, and the previews read no chat again', async (t) => {
  voice._resetVoice(async () => 'Check the deploy.');
  const v = voice.saveVoice(wav(), null);
  const rewound = voice.saveVoice(wav(), null);
  const ev = (e: object) => `${JSON.stringify(e)}\n`;
  const lines = (id: string) =>
    [
      { id: `${id}-1`, at: now - 50_000, kind: 'user', text: 'go', by: 'person', mode: 'continue' },
      { id: `${id}-2`, at: now - 40_000, kind: 'tool', name: 'Bash', summary: 'ls', input: '{"command":"ls"}' },
      { id: `${id}-3`, at: now - 30_000, kind: 'done', summary: 'Did it', links: [] },
    ].map(ev).join('');
  for (const id of [...ids, 'old']) fs.writeFileSync(path.join(data, 'events', `${id}.jsonl`), lines(id));
  // An old message (`by: 'tim'`, read as the person's) with a recording whose transcript was not ready.
  fs.appendFileSync(path.join(data, 'events', 'open-b.jsonl'), ev({ id: 'open-b-voice', at: now - 20_000, kind: 'user', text: '', by: 'tim', mode: 'continue', voice: voice.voiceMeta(v) }));
  // One left pending but rewound since (hidden): it does not go out.
  fs.appendFileSync(path.join(data, 'events', 'open-a.jsonl'), ev({ id: 'open-a-voice', at: now - 20_000, kind: 'user', text: '', by: 'person', mode: 'continue', voice: voice.voiceMeta(rewound) }) + ev({ patch: 'open-a-voice', fields: { hidden: 'rewound' } }));
  fs.appendFileSync(path.join(data, 'events', 'open-c.jsonl'), ev({ id: 'open-c-ask', at: now - 20_000, kind: 'ask', question: 'Deploy now?', options: [{ label: 'Yes' }], links: [], commands: [] }));
  fs.appendFileSync(path.join(data, 'events', 'open-d.jsonl'), ev({ id: 'open-d-err', at: now - 20_000, kind: 'error', text: 'Out of disk' }));

  const reads = new Map<string, number>();
  const read = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (typeof file === 'string' && path.dirname(file) === path.join(data, 'events')) reads.set(path.basename(file, '.jsonl'), (reads.get(path.basename(file, '.jsonl')) ?? 0) + 1);
    return (read as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof fs.readFileSync);
  recover();
  assert.deepEqual(Object.fromEntries(reads), { 'open-a': 1, 'open-b': 1, 'open-c': 1, 'open-d': 1 }, 'one read per open chat, none of the archived one');
  // The first phone list after the start: every list is out of memory again (budget), the kept cards answer.
  reads.clear();
  assert.deepEqual(ids.map((id) => previewOf(store.getTask(id)!)), ['Did it', 'Did it', 'Deploy now?', 'Out of disk']);
  assert.deepEqual(Object.fromEntries(reads), {}, 'the previews read no chat file');
  mock.mock.restore();

  await until('the voice message has its transcript', () => {
    const e = store.getEvents('open-b').find((x) => x.id === 'open-b-voice');
    return e?.kind === 'user' && e.voice?.state === 'done';
  }, 5000);
  const e = store.getEvents('open-b').find((x) => x.id === 'open-b-voice');
  assert.ok(e?.kind === 'user' && e.text === 'Check the deploy.' && e.by === 'person');
  const hidden = store.rawEvents('open-a').find((x) => x.id === 'open-a-voice');
  assert.ok(hidden?.kind === 'user' && hidden.voice?.state === 'pending', 'the rewound one was not sent');
});
