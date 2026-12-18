import { test } from "node:test";
import assert from "node:assert/strict";
import { newTrace, note, traceText, verdict } from "./scrolldiag.ts";

test("a chat at its bottom, or one the person scrolled, is not reported", () => {
  const t = newTrace(0);
  assert.equal(verdict(t, true, 0), null);
  assert.equal(verdict(t, true, 4), null);
  t.touched = true;
  assert.equal(verdict(t, false, 900), null);
});

test("a chat that let go of its bottom names what made it", () => {
  const t = newTrace(1000);
  note(t, 1200.4, "size", { top: 0, max: 5000.6, stick: true });
  note(t, 1300, "leave", { prev: 4000, top: 3000, max: 5000 });
  assert.equal(verdict(t, false, 2000), "Chat opened away from its bottom (leave)");
  note(t, 1400, "card", { to: 100 });
  assert.equal(verdict(t, false, 2000), "Chat opened away from its bottom (card)");
  assert.equal(verdict(newTrace(0), false, 50), "Chat opened away from its bottom (let go)");
  assert.equal(verdict(newTrace(0), true, 50), "Chat opened away from its bottom (follows but not down)");
});

test("one report per open", () => {
  const t = newTrace(0);
  t.sent = true;
  assert.equal(verdict(t, false, 900), null);
});

test("the trace is numbers in lines, times from the open, rounded", () => {
  const t = newTrace(1000);
  note(t, 1200.4, "size", { top: 10.6, stick: true });
  assert.equal(traceText(t, { gap: 900 }), "gap=900\nt=200 ev=size top=11 stick=true");
});

test("a long trace keeps its first entries and the person's first touch", () => {
  const t = newTrace(0);
  for (let i = 0; i < 100; i++) note(t, i, "size");
  note(t, 200, "touch");
  assert.equal(t.entries.length, 61);
  assert.equal(t.entries.at(-1)?.ev, "touch");
});
