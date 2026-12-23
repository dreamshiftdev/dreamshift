// KeePass field references: `{REF:P@I:<uuid>}` in an entry's field stands for the password (P) of the entry with that
// UUID (I). https://keepass.info/help/base/fieldrefs.html. Exports keep the reference as it is, so both readers
// (pwimport.ts for files, keepassxc.ts for a connected database) put the value in its place. Pure.

/** `id`: the entry's UUID as 32 hex digits ('' when the export has none). */
export type RefEntry = { id: string; fields: Record<string, string> };

const FIELD: Record<string, string> = { T: 'Title', U: 'UserName', P: 'Password', A: 'URL', N: 'Notes' };
const REF = /\{REF:([TUPANI])@([TUPANIO]):([^{}]+)\}/gi;
/** The longest value references may build: entries that point at each other several times would grow without end. */
const MAX_VALUE = 10_000;
/** How many entries one reference may pass through. */
const MAX_DEPTH = 100;

/** Reads a standard field with its references filled in. Null: one leads nowhere (no such entry, a circle, a custom
 *  field). An entry is found by the exact text, the first one in file order. References see only `entries`. */
export function refReader(entries: RefEntry[]): (e: RefEntry, field: string) => string | null {
  const indexes = new Map<string, Map<string, RefEntry>>();
  const find = (by: string, value: string): RefEntry | undefined => {
    let index = indexes.get(by);
    if (!index) {
      index = new Map();
      for (const e of entries) {
        const key = by === 'I' ? e.id.toLowerCase() : e.fields[FIELD[by]];
        if (key && !index.has(key)) index.set(key, e);
      }
      indexes.set(by, index);
    }
    return index.get(by === 'I' ? value.trim().toLowerCase() : value);
  };
  // Null while a field is being read, so a circle ends there.
  const done = new Map<RefEntry, Map<string, string | null>>();
  const read = (e: RefEntry, field: string, depth: number): string | null => {
    const raw = e.fields[field] ?? '';
    if (!/\{REF:/i.test(raw)) return raw;
    if (depth > MAX_DEPTH) return null;
    let mine = done.get(e);
    if (!mine) done.set(e, (mine = new Map()));
    if (mine.has(field)) return mine.get(field)!;
    mine.set(field, null);
    let out = '';
    let at = 0;
    for (const m of raw.matchAll(REF)) {
      const from = find(m[2].toUpperCase(), m[3]);
      const want = m[1].toUpperCase();
      const value = !from ? null : want === 'I' ? from.id.toUpperCase() : read(from, FIELD[want], depth + 1);
      if (value === null) return null;
      out += raw.slice(at, m.index) + value;
      if (out.length > MAX_VALUE) return null;
      at = m.index + m[0].length;
    }
    out += raw.slice(at);
    mine.set(field, out);
    return out;
  };
  return (e, field) => read(e, field, 0);
}
