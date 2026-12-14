// The folder picker's path completion: a typed path (`~/Des`, `/Users/me/Dev`) split into the folder to list and the
// start of the name being typed. The service lists the folders (`/api/folders/children`); this is the pure part.

/** `~/Des` → `{ dir: '~/', prefix: 'Des' }`; `~/Desktop/Tas` → `{ dir: '~/Desktop/', prefix: 'Tas' }`; `~` → `{ dir: '~/', prefix: '' }`.
 *  Text that is not a path (does not start with `~/` or `/`, or is `~name`) gives null: the picker then only filters its list. */
export function splitTyped(q: string): { dir: string; prefix: string } | null {
  const t = q.trim();
  if (t === '~') return { dir: '~/', prefix: '' };
  if (!t.startsWith('~/') && !t.startsWith('/')) return null;
  const i = t.lastIndexOf('/');
  return { dir: t.slice(0, i + 1), prefix: t.slice(i + 1) };
}

/** The text after Tab on a folder: its path and a slash, so the next level can be typed or completed. */
export const completed = (dir: string, name: string): string => `${dir}${name}/`;
