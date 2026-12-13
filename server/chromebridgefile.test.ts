// The Chrome bridge's token file (chrome-bridge.json): one that does not read is kept aside, and the next token
// request does not save a file with only its own token over it. A missing file is a first start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cbfile-'));
process.env.TASKDESK_DATA = TMP;

const cb = await import('./chromebridge.ts');
const FILE = path.join(TMP, 'chrome-bridge.json');
const broken = () => fs.readdirSync(TMP).filter((f) => f.startsWith('chrome-bridge.json.broken-'));
const quietErrors = () => {
  const orig = console.error;
  console.error = () => {};
  return () => { console.error = orig; };
};

test.beforeEach(() => {
  fs.rmSync(FILE, { force: true });
  for (const f of broken()) fs.rmSync(path.join(TMP, f));
});
test.after(() => {
  cb._resetChromeBridges();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('a readable file keeps every person\'s token', () => {
  const a = cb.getOrCreateBridgeToken('alice');
  const b = cb.getOrCreateBridgeToken('bob');
  assert.equal(cb.getOrCreateBridgeToken('alice'), a);
  assert.equal(cb.getOrCreateBridgeToken('bob'), b);
  assert.deepEqual(broken(), []);
});

test('a file that does not read is kept; the next token request does not write over it', () => {
  cb.getOrCreateBridgeToken('alice');
  cb.getOrCreateBridgeToken('bob');
  const text = fs.readFileSync(FILE, 'utf8');
  const cut = text.slice(0, text.length - 20);
  fs.writeFileSync(FILE, cut);
  const restore = quietErrors();
  try {
    cb.getOrCreateBridgeToken('alice');
  } finally {
    restore();
  }
  assert.equal(broken().length, 1, 'the damaged file is kept beside the new one');
  assert.equal(fs.readFileSync(path.join(TMP, broken()[0]), 'utf8'), cut);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(FILE, 'utf8')), 'the new file reads');
});

test('a missing file is a first start: nothing is kept aside', () => {
  assert.ok(cb.getOrCreateBridgeToken('carol'));
  assert.deepEqual(broken(), []);
});
