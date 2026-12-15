// Phone codes typed by hand (server/paircodes.ts): once, until the link expires, wrong tries limited.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makePairCode, resetPairCodes, takePairCode } from './paircodes.ts';

const LINK = 'taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A5272&key=k&token=t';
beforeEach(() => resetPairCodes());

test('a code gives its link once, typed any way', () => {
  const now = 1_000_000;
  const shown = makePairCode(LINK, now + 30 * 60_000, now)!;
  assert.match(shown, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  const typed = ` ${shown.toLowerCase().replace(/-/g, ' ')} `;
  assert.deepEqual(takePairCode(typed, '192.0.2.1', now + 1000), { ok: true, link: LINK });
  const again = takePairCode(shown, '192.0.2.1', now + 2000);
  assert.equal(again.ok, false);
  assert.equal(!again.ok && again.status, 404);
});

test('an expired code is gone', () => {
  const now = 1_000_000;
  const shown = makePairCode(LINK, now + 60_000, now)!;
  const r = takePairCode(shown, '192.0.2.1', now + 60_000);
  assert.equal(!r.ok && r.status, 404);
});

test('wrong tries: 10 per address in 10 minutes, then 429 even for the right code; others still try', () => {
  const now = 1_000_000;
  const shown = makePairCode(LINK, now + 30 * 60_000, now)!;
  for (let i = 0; i < 10; i++) assert.equal((takePairCode('0000-0000-0000', '192.0.2.1', now) as { status: number }).status, 404);
  assert.equal((takePairCode(shown, '192.0.2.1', now) as { status: number }).status, 429);
  assert.equal((takePairCode('nonsense', '192.0.2.1', now) as { status: number }).status, 429);
  // Ten minutes later the address may try again.
  assert.deepEqual(takePairCode(shown, '192.0.2.1', now + 10 * 60_000), { ok: true, link: LINK });
});

test('wrong tries from many addresses: 300 in 10 minutes stop all tries', () => {
  const now = 1_000_000;
  const shown = makePairCode(LINK, now + 30 * 60_000, now)!;
  for (let i = 0; i < 300; i++) takePairCode('0000-0000-0000', `198.51.100.${i % 250}-${i}`, now);
  assert.equal((takePairCode(shown, '203.0.113.9', now) as { status: number }).status, 429);
});
