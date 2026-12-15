// Phone codes to type by hand (web/paircode.ts has the shared rules, docs/phone-setup.md "Type the code"). Add phone
// (POST /api/mesh/join kind phone, the person's own click) makes the invite link and, while the server's own sign-in
// address listens (signinreturn.ts), a short code for it; the phone app asks that public address for the link behind
// the code (GET /pair/<code>) and pairs with it as if it had scanned the QR code.
//
// The link is as strong as the QR code (a one-time network key and the phone token), so the code is guarded: 60 random
// bits, valid as long as the link (30 minutes), used once (the first right answer takes it), kept only in memory (a
// restart drops every code), and wrong tries are limited per address and overall. A guess then needs about 2^59 tries.
import { randomBytes } from 'node:crypto';
import { formatCode, makeCode, normalizeCode } from '../web/paircode.ts';

type Entry = { link: string; until: number };
const codes = new Map<string, Entry>();
const MAX_CODES = 1000;

/** Wrong tries: per address 10 in 10 minutes, all together 300 in 10 minutes (then every try waits). */
const WINDOW_MS = 10 * 60_000;
const PER_IP = 10;
const ALL = 300;
const wrong = new Map<string, { start: number; n: number }>();
let wrongAll = { start: 0, n: 0 };

function sweep(now: number) {
  for (const [k, v] of codes) if (v.until <= now) codes.delete(k);
  for (const [k, v] of wrong) if (now - v.start >= WINDOW_MS) wrong.delete(k);
  if (wrong.size > 50_000) wrong.clear();
}

/** A code for `link` until `until` (ms), shown as ABCD-EFGH-JKMN; null when too many codes are open. */
export function makePairCode(link: string, until: number, now = Date.now()): string | null {
  sweep(now);
  if (codes.size >= MAX_CODES) return null;
  let code = makeCode((n) => randomBytes(n));
  while (codes.has(code)) code = makeCode((n) => randomBytes(n));
  codes.set(code, { link, until });
  return formatCode(code);
}

export type PairAnswer = { ok: true; link: string } | { ok: false; status: number; error: string };

const TOO_MANY = 'Too many wrong codes. Wait 10 minutes, then try again.';
const WRONG = 'This code is wrong, used or expired. Make a new one on the computer: Settings › Environments › Taskdesk network › Add phone.';

/** The link behind a typed code (once), or why not. `ip`: the asking address, for the limits. */
export function takePairCode(typed: string, ip: string, now = Date.now()): PairAnswer {
  sweep(now);
  if (now - wrongAll.start >= WINDOW_MS) wrongAll = { start: now, n: 0 };
  const mine = wrong.get(ip);
  if ((mine && mine.n >= PER_IP) || wrongAll.n >= ALL) return { ok: false, status: 429, error: TOO_MANY };
  const code = normalizeCode(typed);
  const hit = code ? codes.get(code) : undefined;
  if (code && hit && hit.until > now) {
    codes.delete(code);
    return { ok: true, link: hit.link };
  }
  if (mine) mine.n++;
  else wrong.set(ip, { start: now, n: 1 });
  wrongAll.n++;
  return { ok: false, status: 404, error: WRONG };
}

/** For tests. */
export function resetPairCodes() {
  codes.clear();
  wrong.clear();
  wrongAll = { start: 0, n: 0 };
}
