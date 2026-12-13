// The paired computers' own file (mac.json): one that does not read is kept aside, and the next unpair or pairing does
// not write an empty state over it (that unpaired every computer of every person). A missing file is a first start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macchfile-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';

const mc = await import('./macchannel.ts');
const FILE = path.join(data, 'mac.json');
const broken = () => fs.readdirSync(data).filter((f) => f.startsWith('mac.json.broken-'));
const mac = { id: 'm1', name: 'Work computer', pairedAt: 1 };
const good = () => JSON.stringify({ multi: true, macs: { alice: mac }, all: { alice: [mac] }, primary: { alice: 'm1' }, pending: {}, pendingAll: {}, lastGuard: {}, quiet: {} }, null, 2);
const quietErrors = () => {
  const orig = console.error;
  console.error = () => {};
  return () => { console.error = orig; };
};

test.beforeEach(() => {
  fs.rmSync(FILE, { force: true });
  for (const f of broken()) fs.rmSync(path.join(data, f));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a readable mac.json is read as before', () => {
  fs.writeFileSync(FILE, good());
  assert.equal(mc.hasPairedMac('alice'), true);
  assert.deepEqual(broken(), []);
});

test('a mac.json that does not read is kept; the next unpair does not write an empty state over it', () => {
  const text = good();
  fs.writeFileSync(FILE, text.slice(0, Math.floor(text.length * 0.6)));
  const restore = quietErrors();
  try {
    assert.equal(mc.hasPairedMac('alice'), false);
    mc.unpair('alice', 'm1'); // the save that used to wipe the cut-off file
  } finally {
    restore();
  }
  assert.equal(broken().length, 1, 'the damaged file is kept beside the new one');
  assert.equal(fs.readFileSync(path.join(data, broken()[0]), 'utf8'), text.slice(0, Math.floor(text.length * 0.6)));
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(FILE, 'utf8')), 'the new file reads');
});

test('a missing mac.json is a first start: nothing is kept aside', () => {
  assert.equal(mc.hasPairedMac('alice'), false);
  assert.deepEqual(broken(), []);
});
