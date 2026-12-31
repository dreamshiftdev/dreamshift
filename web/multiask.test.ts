import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { answerText, answered, emptyPage, isPagedAnswer, pageAnswer, pagesOf, pickOn, pickPage, stepPage, type PageState } from "./multiask.ts";

// The same cases run in the phone apps: ios/DreamshiftTests/MultiAskTests.swift and Android's MultiAskTest.
const cases = JSON.parse(fs.readFileSync(new URL("./multiask.cases.json", import.meta.url), "utf8"));

test("pagesOf: the card's own question first, reminders left out (multiask.cases.json)", () => {
  const p = pagesOf(cases.ask);
  assert.deepEqual(
    p.map((x) => ({ question: x.question, labels: x.options.map((o) => o.label), multi: !!x.multi })),
    cases.pages,
  );
});

/** Plays a case: its picks, then the text typed into Other (and, with `again`, Other picked once more). */
function play(c: { page: number; picks: number[]; other?: string; again?: boolean }): PageState {
  const page = pagesOf(cases.ask)[c.page];
  let s = emptyPage();
  for (const i of c.picks) s = pickOn(page, s, i);
  if (c.other !== undefined && s.other !== null) s = { ...s, other: c.other };
  if (c.again) s = pickOn(page, s, -1);
  return s;
}

for (const c of cases.picks)
  test(`pickOn: ${c.name}`, () => {
    const s = play(c);
    const page = pagesOf(cases.ask)[c.page];
    assert.deepEqual(s.picked, c.picked);
    assert.equal(s.other !== null, c.otherOn);
    assert.equal(answered(s), c.answered);
    assert.equal(pageAnswer(page, s), c.answer);
  });

for (const c of cases.answers)
  test(`answerText: ${c.name}`, () => {
    const pages = pagesOf(cases.ask);
    const text = answerText(pages, c.states);
    assert.equal(text, c.text);
    assert.equal(isPagedAnswer(cases.ask, text), true);
  });

test("pickPage: clears Other target on preset pick and keeps it while multi-selecting", () => {
  const [single, multi] = pagesOf(cases.ask);
  const s1 = pickPage(single, emptyPage(), -1);
  assert.equal(s1.target, "set");
  assert.equal(s1.state.other, "");

  const s2 = pickPage(single, s1.state, 0);
  assert.equal(s2.target, "clear");
  assert.equal(s2.state.other, null);
  assert.deepEqual(s2.state.picked, [0]);

  const m1 = pickPage(multi, emptyPage(), -1);
  assert.equal(m1.target, "set");
  const m2 = pickPage(multi, m1.state, 0);
  assert.equal(m2.target, "keep");
  assert.equal(m2.state.other, "");
  assert.deepEqual(m2.state.picked, [0]);
  const m3 = pickPage(multi, m2.state, -1);
  assert.equal(m3.target, "clear");
  assert.equal(m3.state.other, null);
  const m4 = pickPage(multi, m3.state, 1);
  assert.equal(m4.target, "clear");
  assert.deepEqual(m4.state.picked, [0, 1]);
});

test("stepPage: flags moves across questions and clamps edges without moving", () => {
  assert.deepEqual(stepPage(0, 1, 3), { at: 1, moved: true });
  assert.deepEqual(stepPage(1, 0, 3), { at: 0, moved: true });
  assert.deepEqual(stepPage(0, -1, 3), { at: 0, moved: false });
  assert.deepEqual(stepPage(2, 3, 3), { at: 2, moved: false });
  assert.deepEqual(stepPage(1, 1, 3), { at: 1, moved: false });
});

test("DockPages: clears stale Other target via pickPage, stepPage, arrows and card key", () => {
  const src = fs.readFileSync(new URL("./Dock.tsx", import.meta.url), "utf8");
  const start = src.indexOf("function DockPages(");
  const end = src.indexOf("function useModEnter(", start);
  const block = src.slice(start, end);
  assert.ok(src.includes("<DockPages key={ask.id}"), "DockPages is keyed by ask.id");
  assert.ok(!block.includes("else if (i < 0) clearCardTarget"), "preset picks clear Other too");
  assert.ok(block.includes("pickPage("), "choose delegates target updates to pickPage");
  assert.ok(block.includes("stepPage("), "go uses stepPage");
  assert.ok(!block.includes("setAt((a) =>"), "arrow keys route through go instead of bypassing it");
});
