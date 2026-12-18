import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameVerdict, isRawPreviewUrl, probeFrame, retriable, retryDelay } from './framecheck.ts';

test('a page that answered is shown, whatever the server says now', () => {
  assert.deepEqual(frameVerdict(true, null, false), { act: 'ok' });
});

test('no page answer and no server answer: the pane says it did not load (no blank white pane)', () => {
  assert.deepEqual(frameVerdict(false, null, false), { act: 'fail', error: 'ERR_CONNECTION_FAILED' });
  assert.deepEqual(frameVerdict(false, { status: 502, html: false }, false), { act: 'fail', error: 'HTTP_502' });
  assert.deepEqual(frameVerdict(false, { status: 404, html: false }, true), { act: 'fail', error: 'HTTP_404' });
});

test('the server has the HTML page but the frame showed something else: one more load, then show it as it is', () => {
  assert.deepEqual(frameVerdict(false, { status: 200, html: true }, false), { act: 'retry' });
  assert.deepEqual(frameVerdict(false, { status: 200, html: true }, true), { act: 'ok' });
});

test('an image or another raw file has no script to answer: shown at once', () => {
  assert.deepEqual(frameVerdict(false, { status: 200, html: false }, false), { act: 'ok' });
});

test('only failures that can heal are retried by themselves', () => {
  assert.equal(retriable('HTTP_502'), true);
  assert.equal(retriable('ERR_CONNECTION_FAILED'), true);
  assert.equal(retriable('HTTP_404'), false);
  assert.equal(retriable('HTTP_403'), false);
});

test('retries back off to every 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(retryDelay), [3000, 6000, 12000, 24000, 30000]);
});

test('probeFrame: status and type of a HEAD answer, null for no answer', async () => {
  const ok = (async () => new Response(null, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })) as typeof fetch;
  assert.deepEqual(await probeFrame('/x', 100, ok), { status: 200, html: true });
  const png = (async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch;
  assert.deepEqual(await probeFrame('/x', 100, png), { status: 200, html: false });
  const down = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
  assert.equal(await probeFrame('/x', 100, down), null);
  const hang = ((_u: unknown, init?: RequestInit) => new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted'))))) as typeof fetch;
  assert.equal(await probeFrame('/x', 20, hang), null);
});

test('isRawPreviewUrl: images and SVGs skip the shim wait, HTML and documents wait for hello', () => {
  assert.equal(isRawPreviewUrl('/local-browser/abc/shot.png'), true);
  assert.equal(isRawPreviewUrl('/local-browser/abc/logo.SVG?v=2#top'), true);
  assert.equal(isRawPreviewUrl('/local-browser/abc/index.html'), false);
  assert.equal(isRawPreviewUrl('/local-browser/abc/report.pdf'), false);
  assert.equal(isRawPreviewUrl('/local-browser/abc/'), false);
});
