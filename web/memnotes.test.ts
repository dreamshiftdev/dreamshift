import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { MemoryNoteMeta, MemoryType } from "./api.ts";
import { NOTES_PAGE, filterNotes, resolveNoteType } from "./memnotes.ts";

const makeNote = (i: number, type: MemoryType): MemoryNoteMeta => ({
  name: `note-${i}`,
  description: `Note ${i}`,
  type,
  file: `note-${i}.md`,
  updated: "2026-12-28",
  source: "person",
  project: null,
  bytes: 100,
  mtimeMs: 1000 + i,
});

test("resolveNoteType resets to all when notes drop to NOTES_PAGE or the selected type disappears", () => {
  const thirteen = [
    ...Array.from({ length: NOTES_PAGE }, (_, i) => makeNote(i, "user")),
    makeNote(NOTES_PAGE, "feedback"),
  ];
  assert.equal(resolveNoteType(thirteen, "feedback"), "feedback");
  assert.equal(resolveNoteType(thirteen, "user"), "user");

  // Forgetting the feedback note drops total to NOTES_PAGE (12), hiding the filter bar.
  const twelve = thirteen.slice(0, NOTES_PAGE);
  assert.equal(resolveNoteType(twelve, "feedback"), "all");
  assert.equal(resolveNoteType(twelve, "user"), "all");
  assert.equal(filterNotes(twelve, "", "feedback").length, NOTES_PAGE);

  // With > NOTES_PAGE notes remaining, forgetting the last feedback note still resets to all.
  const fourteenUsers = Array.from({ length: NOTES_PAGE + 2 }, (_, i) => makeNote(i, "user"));
  assert.equal(resolveNoteType(fourteenUsers, "feedback"), "all");
  assert.equal(resolveNoteType(fourteenUsers, "user"), "user");
  assert.equal(filterNotes(fourteenUsers, "", "feedback").length, NOTES_PAGE + 2);
});

test("MemoryPage normalizes stale type filters with resolveNoteType", () => {
  const src = fs.readFileSync(new URL("./Memory.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("resolveNoteType("), "MemoryPage should normalize type with resolveNoteType");
});
