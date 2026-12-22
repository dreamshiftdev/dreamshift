// The reply box and a card's form (cardtarget.ts): a value typed for a field goes with the form, the person's own
// message never does.
import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as { window?: unknown }).window ??= new EventTarget();
const { cardTarget, clearCardTarget, registerDraft, setCardTarget, takeFieldDraft } = await import("./cardtarget.ts");

const at = (task: string, field: number, card = "form") => setCardTarget({ task, card, field, label: "", send: async () => true }, { focus: false });
/** A reply box holding `text`. */
function boxOf(task: string, text = "") {
  const box = { text };
  registerDraft(task, { get: () => box.text, clear: () => void (box.text = ""), put: (t) => void (box.text = t), focus: () => {} });
  return box;
}

test("a value typed in the reply box is the field's, and leaves the box", () => {
  const box = boxOf("a");
  at("a", 1);
  assert.equal(takeFieldDraft("a", "form"), null, "nothing typed yet");
  box.text = " 553127 ";
  assert.deepEqual(takeFieldDraft("a", "form"), { field: 1, text: "553127" });
  assert.equal(box.text, "");
});

test("a message that waited in the box before the form is never a field's value, on any of its fields", () => {
  const box = boxOf("b", "Also export March");
  at("b", 0);
  assert.equal(takeFieldDraft("b", "form"), null);
  at("b", 1);
  assert.equal(takeFieldDraft("b", "form"), null);
  assert.equal(box.text, "Also export March");
  // Changed since: now it is typed for the field.
  box.text = "553127";
  assert.deepEqual(takeFieldDraft("b", "form"), { field: 1, text: "553127" });
});

test("a chat opened with a saved draft and an open form: the card is there before the reply box", () => {
  at("c", 0);
  const box = boxOf("c", "Saved draft");
  assert.equal(takeFieldDraft("c", "form"), null);
  assert.equal(box.text, "Saved draft");
});

test("only the form the box points at takes the text", () => {
  const box = boxOf("d");
  at("d", 0);
  box.text = "x";
  assert.equal(takeFieldDraft("d", "other"), null);
  setCardTarget({ task: "d", card: "form", label: "Question or instructions", send: async () => true }, { focus: false });
  assert.equal(takeFieldDraft("d", "form"), null, "a question on the card is no field");
  clearCardTarget("d");
  assert.equal(cardTarget("d"), null);
  assert.equal(takeFieldDraft("d", "form"), null);
  assert.equal(box.text, "x");
});
