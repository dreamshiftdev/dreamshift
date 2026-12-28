// Text cuts at a length limit, never through an emoji. Half a surrogate pair is invalid JSON for the phone apps'
// decoders; toWire (server/publictask.ts) repairs everything sent to the apps, so these keep cut text whole everywhere else.
// Every text cut uses them instead of slice; slice(0, N) stays for lists.

/** The first `max` characters of `text`, one fewer when `max` would split a surrogate pair. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const c = text.charCodeAt(max - 1);
  return text.slice(0, max > 0 && c >= 0xd800 && c <= 0xdbff ? max - 1 : max);
}

/** The last `max` characters of `text`: a low surrogate left at the start by the cut goes. Output, stderr and log tails. */
export const clipEnd = (text: string, max: number) => text.slice(-max).replace(/^[\uDC00-\uDFFF]/, '');

/** `text` cut to at most `max` characters with "…" as the last one when it was longer, never through an emoji. */
export function clipDots(text: string, max: number): string {
  return text.length <= max ? text : `${clip(text, max - 1)}…`;
}

/** `value` as JSON (indented by 2) of at most `max` characters that still parses (a cut text is no JSON, and its reader
 *  then guesses from the first fields). First the longest strings are cut, all to the longest length that fits; when
 *  even that would cut short strings (a file's path), the long ones go to "…" and the short ones stay whole, then lists
 *  keep their first entries. A step's tool input of every engine is stored with it. */
export function clipJson(value: unknown, max: number): string {
  const whole = JSON.stringify(value, null, 2) ?? '';
  if (whole.length <= max) return whole;
  const v: unknown = JSON.parse(whole);
  // Strings longer than `long` are cut to `to`; lists keep `items` entries.
  const at = (long: number, to = long, items = Infinity): string => {
    const cut = (x: unknown): unknown =>
      typeof x === 'string' ? (x.length > long ? clipDots(x, to) : x) : Array.isArray(x) ? x.slice(0, items).map(cut) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, cut(y)])) : x;
    return JSON.stringify(cut(v), null, 2);
  };
  /** The largest n in [lo, hi] for which `ok(n)`, or lo - 1. */
  const most = (lo: number, hi: number, ok: (n: number) => boolean) => {
    let n = lo - 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (ok(mid)) (n = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    return n;
  };
  const SHORT = 160;
  const n = most(SHORT, max, (m) => at(m).length <= max);
  if (n >= SHORT) return at(n);
  const items = most(0, max, (k) => at(SHORT, 1, k).length <= max);
  return items >= 0 ? at(SHORT, 1, items) : Array.isArray(v) ? '[]' : v && typeof v === 'object' ? '{}' : '""';
}
