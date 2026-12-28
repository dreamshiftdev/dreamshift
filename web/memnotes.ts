// Pure filtering rules for Settings › Memory notes (web/Memory.tsx). Tested in web/memnotes.test.ts.
import type { MemoryNoteMeta, MemoryType } from "./api.ts";
import { matches } from "./search.ts";

export type TypeFilter = MemoryType | "all";
/** A long list shows this many notes first; "Show more" adds the same again. */
export const NOTES_PAGE = 12;

/** The effective type filter for the current notes list: resets to "all" when the type filter bar is hidden
 *  (notes.length <= NOTES_PAGE) or when no note of the selected type remains. */
export function resolveNoteType(notes: readonly Pick<MemoryNoteMeta, "type">[], type: TypeFilter): TypeFilter {
  if (type === "all" || notes.length <= NOTES_PAGE) return "all";
  return notes.some((n) => n.type === type) ? type : "all";
}

/** The notes that match the search words (all words, in name, description or type) and the type filter, newest first. */
export function filterNotes(notes: MemoryNoteMeta[], q: string, type: TypeFilter = "all"): MemoryNoteMeta[] {
  const active = resolveNoteType(notes, type);
  const hit = (n: MemoryNoteMeta) => matches([n.name, n.description, n.type], q);
  return notes.filter((n) => (active === "all" || n.type === active) && hit(n)).sort((a, b) => b.mtimeMs - a.mtimeMs);
}
