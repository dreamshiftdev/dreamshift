import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FinalUploadError, RETRY_WAITS, UPLOAD_LIMIT, readNow, retryable, sendFile, uploadErrorText } from './uploadfile.ts';
import type { Upload } from './api.ts';

const tr = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n]));
const noWait = async () => {};
const ok: Upload = { path: '/data/uploads/a.png', name: 'a.png', size: 3 };

test('a network failure or a passing server error is tried again, a 4xx is not', () => {
  assert.equal(retryable(new TypeError('Failed to fetch')), true);
  for (const s of [500, 502, 503, 504, 408, 429]) assert.equal(retryable(new Error(`HTTP ${s}`)), true, String(s));
  for (const s of [400, 403, 404, 413]) assert.equal(retryable(new Error(`HTTP ${s}`)), false, String(s));
  assert.equal(retryable(new Error('The file is larger than 50 MB.')), false);
  assert.equal(retryable(new FinalUploadError('x')), false);
});

test('an upload that fails once on the network goes through on the next try', async () => {
  let tries = 0;
  const waits: number[] = [];
  const got = await sendFile(new File(['png'], 'a.png', { type: 'image/png' }), async () => (++tries === 1 ? Promise.reject(new TypeError('Failed to fetch')) : ok), tr, async (ms) => void waits.push(ms));
  assert.deepEqual(got, ok);
  assert.equal(tries, 2);
  assert.deepEqual(waits, [RETRY_WAITS[0]]);
});

test('three network failures give up with a plain reason', async () => {
  let tries = 0;
  await assert.rejects(sendFile(new File(['png'], 'a.png'), async () => (tries++, Promise.reject(new TypeError('Failed to fetch'))), tr, noWait), (e) => {
    assert.equal(uploadErrorText(e, tr), 'No connection to the server. Remove it and add it again.');
    return true;
  });
  assert.equal(tries, RETRY_WAITS.length + 1);
});

test('a refused upload is not tried again and keeps the server reason', async () => {
  let tries = 0;
  await assert.rejects(sendFile(new File(['x'], 'a.png'), async () => (tries++, Promise.reject(new Error('Read-only view'))), tr, noWait), /Read-only view/);
  assert.equal(tries, 1);
  assert.equal(uploadErrorText(new Error('HTTP 502'), tr), 'The server did not take it (502). Remove it and add it again.');
});

test('the bytes are read before the upload, so a file that vanishes after the drop still goes', async () => {
  const sent: File[] = [];
  await sendFile(new File(['abc'], 'shot.png', { type: 'image/png' }), async (f) => (sent.push(f), ok), tr, noWait);
  assert.equal(await sent[0].text(), 'abc');
  assert.equal(sent[0].name, 'shot.png');
  assert.equal(sent[0].type, 'image/png');
});

test('a file that cannot be read, or is too large, fails at once with what to do', async () => {
  const unreadable = new File(['x'], 'folder');
  Object.defineProperty(unreadable, 'arrayBuffer', { value: () => Promise.reject(new DOMException('gone', 'NotReadableError')) });
  let called = false;
  await assert.rejects(sendFile(unreadable, async () => ((called = true), ok), tr, noWait), (e) => {
    assert.ok(e instanceof FinalUploadError);
    assert.match(uploadErrorText(e, tr), /Save it to a folder first/);
    return true;
  });
  assert.equal(called, false);
  const big = new File(['x'], 'big.mov');
  Object.defineProperty(big, 'size', { value: UPLOAD_LIMIT + 1 });
  await assert.rejects(readNow(big, tr), /larger than 50 MB/);
});
