// The speech worker runs one request with a model at a time: a request for another model waits until the running one is
// over, since loading it unloads the model in use. A fake transcribe-cpp stands in for the native library; like the
// real one, its model opens no more sessions once it is disposed. The worker is a process of its own, as in engine.ts.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-speechworker-'));
const lib = path.join(dir, 'transcribe.mjs');
fs.writeFileSync(
  lib,
  `const later = (ms) => new Promise((r) => setTimeout(r, ms));
let held = 0;
export class TranscribeModel {
  static async load(file) {
    await later(5);
    held++;
    return new TranscribeModel(file);
  }
  constructor(file) {
    this.file = file;
    this.backend = 'cpu';
    this.arch = 'fake';
    this.capabilities = { languages: [], maxAudioMs: 1000 };
  }
  supports() { return false; }
  dispose() { this.disposed = true; held--; }
  createSession() {
    if (this.disposed) throw new Error('model has been disposed');
    return { run: async () => { await later(50); return { text: this.file + ':' + held }; }, dispose() {} };
  }
}
export const getAvailableBackendsAsync = async () => [{ kind: 'cpu', deviceType: 'cpu', name: 'cpu', description: '' }];
`,
);

const worker = fork(fileURLToPath(new URL('./worker.ts', import.meta.url)), [], {
  serialization: 'advanced',
  execArgv: [],
  env: { ...process.env, TASKDESK_TRANSCRIBE_MODULE: pathToFileURL(lib).href },
});
after(() => {
  worker.kill();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Reply = { id: number; ok: boolean; value?: unknown; error?: string };
const order: number[] = [];
const waiting = new Map<number, (r: Reply) => void>();
worker.on('message', (r: Reply) => {
  order.push(r.id);
  waiting.get(r.id)?.(r);
});
const ask = (id: number, msg: Record<string, unknown>) =>
  new Promise<Reply>((resolve) => {
    waiting.set(id, resolve);
    worker.send({ id, ...msg });
  });
// Three seconds for a model that takes one at once: several sessions, so a model unloaded halfway shows.
const transcribe = (id: number, model: string) => ask(id, { op: 'transcribe', model, backend: 'cpu', threads: 1, vad: null, filterSilence: false, pcm: new Float32Array(3 * 16000) });
const text = (r: Reply) => (r.ok ? (r.value as { text: string }).text : r.error);

test('a request for another model does not break the transcription that runs', async () => {
  await transcribe(10, 'a'); // Loaded: the next one starts on it at once.
  const [a, b] = await Promise.all([transcribe(11, 'a'), transcribe(12, 'b')]);
  assert.equal(text(a), Array(4).fill('a:1').join(' '));
  assert.equal(text(b), Array(4).fill('b:1').join(' '));
});

test('requests with different models at once: each finishes on its own model, only one model is loaded', async () => {
  const [a, b, again] = await Promise.all([transcribe(1, 'a'), transcribe(2, 'b'), transcribe(3, 'a')]);
  assert.equal(text(a), Array(4).fill('a:1').join(' '));
  assert.equal(text(b), Array(4).fill('b:1').join(' '));
  assert.equal(text(again), Array(4).fill('a:1').join(' '));
});

test('the device list does not wait for a running transcription', async () => {
  order.length = 0;
  await Promise.all([transcribe(4, 'a'), ask(5, { op: 'backends' })]);
  assert.deepEqual(order, [5, 4]);
});

test('a request that fails does not hold up the next one', async () => {
  const [bad, good] = await Promise.all([ask(6, { op: 'transcribe', model: 'a', backend: 'cpu', threads: 1, vad: null, filterSilence: false, pcm: null }), transcribe(7, 'b')]);
  assert.equal(bad.ok, false);
  assert.equal(text(good), Array(4).fill('b:1').join(' '));
});
