// Diagnosis for "a chat opened somewhere above its end" (ChatScroll.tsx). Opening a chat must show its very bottom
// (.claude/rules/chat-scroll.md), but in the desktop app a working chat still opened several messages up, and a test
// instance with the same chat never did. So the chat keeps a short trace of what it did in its first seconds (the scroll
// events that left the bottom, a tall card shown from its top, the sizes it saw) and, when it is not at its bottom a
// few seconds after opening although the person did not scroll, sends that trace to the error log (web/errors.ts →
// server/clienterrors.ts). Only numbers, never the chat's content. Pure; tested in scrolldiag.test.ts.

/** When after opening (ms) the chat checks that it is still at its bottom. */
export const CHECKS = [1500, 6000, 15000];
/** Entries a trace keeps: the first ones (how it opened) count most. */
const MAX = 60;

export type Entry = { t: number; ev: string } & Record<string, number | string | boolean>;

export type Trace = {
  start: number;
  entries: Entry[];
  /** The person scrolled, clicked or pressed a key in the chat: a chat away from its bottom is theirs, no report. */
  touched: boolean;
  /** One report per chat open. */
  sent: boolean;
};

export function newTrace(now: number): Trace {
  return { start: now, entries: [], touched: false, sent: false };
}

/** Adds an entry (`t`: ms since the chat opened). After MAX, only the person's first touch and reports still go in. */
export function note(trace: Trace, now: number, ev: string, data: Record<string, number | string | boolean> = {}): void {
  if (trace.entries.length >= MAX && ev !== 'touch') return;
  const round = (v: number | string | boolean) => (typeof v === 'number' ? Math.round(v) : v);
  trace.entries.push({ t: Math.round(now - trace.start), ev, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, round(v)])) });
}

/** What a check finds: null when all is well (at the bottom, or the person moved it). `stuck`: the chat still means to
 *  follow the bottom; `gap`: px between its view and its end. */
export function verdict(trace: Trace, stuck: boolean, gap: number): string | null {
  if (trace.sent || trace.touched || gap <= 4) return null;
  // Why it is up: it let go of the bottom (an event left it), or it still follows but was not brought down.
  const left = [...trace.entries].reverse().find((e) => e.ev === 'leave' || e.ev === 'card');
  if (!stuck) return `Chat opened away from its bottom (${left ? left.ev : 'let go'})`;
  return 'Chat opened away from its bottom (follows but not down)';
}

/** The report's text: one line per entry, short keys, numbers only. */
export function traceText(trace: Trace, extra: Record<string, number | string | boolean>): string {
  const line = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
  return [line(extra), ...trace.entries.map((e) => line(e))].join('\n').slice(0, 3900);
}
