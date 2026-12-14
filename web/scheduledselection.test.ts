import assert from "node:assert/strict";
import { test } from "node:test";
import { moveScheduledSelection, resolveScheduledSelection } from "./scheduledselection.ts";

test("pause and resume keep the selected task and job through both reorders", () => {
  // Two tasks can carry jobs with the same ID. The task ID is part of the row key.
  const a = "task-a:shared-job";
  const b = "task-b:shared-job";
  const selected = resolveScheduledSelection([a, b], { key: null, index: 0 });
  const paused = resolveScheduledSelection([b, a], selected);
  assert.deepEqual(paused, { key: a, index: 1 });
  assert.deepEqual(resolveScheduledSelection([a, b], paused), { key: a, index: 0 });
});

test("a removed job falls back at its last visible position, clamped to the remaining rows", () => {
  const selected = { key: "b", index: 1 };
  assert.deepEqual(resolveScheduledSelection(["a", "c"], selected), { key: "c", index: 1 });
  const moved = resolveScheduledSelection(["a", "c", "d", "b"], selected);
  const fallback = resolveScheduledSelection(["a", "c", "d"], moved);
  assert.deepEqual(fallback, { key: "d", index: 2 });
  assert.deepEqual(resolveScheduledSelection(["a", "b", "c", "d"], fallback), { key: "d", index: 3 });
  const empty = resolveScheduledSelection([], fallback);
  assert.deepEqual(empty, { key: null, index: 0 });
  assert.deepEqual(resolveScheduledSelection(["a", "d"], empty), { key: "a", index: 0 });
});

test("keyboard movement starts from the selected identity's current position and stops at both ends", () => {
  const rows = ["b", "a", "c"];
  const selected = { key: "a", index: 0 };
  const forward = moveScheduledSelection(rows, selected, 1);
  const backward = moveScheduledSelection(rows, selected, -1);
  assert.deepEqual(forward, { key: "c", index: 2 });
  assert.deepEqual(backward, { key: "b", index: 0 });
  assert.deepEqual(moveScheduledSelection(rows, forward, 1), forward);
  assert.deepEqual(moveScheduledSelection(rows, backward, -1), backward);
});
