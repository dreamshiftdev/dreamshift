'use strict';
// Where a page of a task's files (/local-browser/<token>/…, legacy /preview/<token>/…) may go. The reference rule;
// iPhone (PageNav.swift) and Android (PageNav.kt) run the same cases (web/pagenav.cases.json).
//
// A page reads the files of its folder, so it stays at its own address: a navigation within the same
// /local-browser/<token>/ on the same server stays in the pane ('stay'), and so do about:, blob: and data: (nothing
// leaves the device). Anywhere else opens only on a person's own click, outside the pane, like any link ('outside');
// without one (a script, a refresh, a page's own redirect) it goes nowhere ('block'). 'other': the page showing is
// no page of a task's files, so this rule says nothing (an outside site or a dev server moves on as it did).

const SCOPE = /^\/(?:local-browser|preview)\/[\w-]{16,40}\//;

function parse(s) {
  try {
    return new URL(String(s));
  } catch {
    return null;
  }
}

/** `page`: the address of the page that shows now; `to`: where it goes; `click`: a person's own click or tap. */
function pageNav(page, to, click) {
  const p = parse(page);
  if (!p || (p.protocol !== 'http:' && p.protocol !== 'https:')) return 'other';
  const scope = SCOPE.exec(p.pathname)?.[0];
  if (!scope) return 'other';
  const t = parse(to);
  if (!t) return 'block';
  if (t.protocol === 'about:' || t.protocol === 'blob:' || t.protocol === 'data:') return 'stay';
  if (t.origin === p.origin && t.pathname.startsWith(scope)) return 'stay';
  return click ? 'outside' : 'block';
}

module.exports = { pageNav };
