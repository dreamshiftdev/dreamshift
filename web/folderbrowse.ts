// The New task folder picker's Browse view: walk the folders under home one level at a time (#2070).
// Pure helpers, so the rows and moves can be tested without a browser.
import { fold, hasFolded } from './find.ts';

/** The path separator a folder path uses: Windows paths from the service come with backslashes. */
const sepOf = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');

/** Drop trailing separators, but keep a root like "/" or "C:\" whole. */
const trimEnd = (p: string) => {
  const t = p.replace(/[\\/]+$/, '');
  return t === '' || /^[A-Za-z]:$/.test(t) ? p : t;
};

/** The immediate child folder names in a `/api/folders/sub` answer (relative paths, any depth), sorted, no repeats. */
export function childFolders(rel: string[]): string[] {
  const names = new Set<string>();
  for (const r of rel) {
    const name = r.split(/[\\/]/)[0];
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
}

/** `name` inside `dir`. */
export function joinDir(dir: string, name: string): string {
  const d = trimEnd(dir);
  const sep = sepOf(d);
  return d.endsWith(sep) ? d + name : `${d}${sep}${name}`;
}

/** The folder above `dir`, or null at `home` or anywhere outside it: browsing stays inside the person's home. */
export function parentDir(dir: string, home: string): string | null {
  const d = trimEnd(dir);
  const h = trimEnd(home);
  if (!h || d === h) return null;
  const sep = sepOf(d);
  if (!d.startsWith(h.endsWith(sep) ? h : h + sep)) return null;
  return d.slice(0, d.lastIndexOf(sep)) || h;
}

export type BrowseRow = { kind: 'use'; path: string } | { kind: 'up'; path: string } | { kind: 'dir'; path: string; name: string };

/**
 * The Browse view's rows: "Use this folder", ".." (not at home), then the child folders whose name contains `q`
 * (case ignored). While `q` is typed the first two rows step aside, so Enter goes into the first match.
 */
export function browseRows(dir: string, home: string, children: string[], q: string): BrowseRow[] {
  const needle = fold(q.trim());
  const rows: BrowseRow[] = [];
  if (!needle) {
    rows.push({ kind: 'use', path: dir });
    const up = parentDir(dir, home);
    if (up) rows.push({ kind: 'up', path: up });
  }
  for (const name of children) if (!needle || hasFolded(name, needle)) rows.push({ kind: 'dir', path: joinDir(dir, name), name });
  return rows;
}

/** `dir` as the Browse view's heading shows it: "~" for home, "~/code/app" below it. */
export function homeRel(dir: string, home: string): string {
  const d = trimEnd(dir);
  const h = trimEnd(home);
  if (!h) return d;
  if (d === h) return '~';
  const sep = sepOf(d);
  return d.startsWith(h + sep) ? `~${sep}${d.slice(h.length + 1)}` : d;
}
