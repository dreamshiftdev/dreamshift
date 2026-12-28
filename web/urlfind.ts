// Where a web address in plain text ends, for every finder of links in running text: mail (mailview.ts linkify), the
// calendar's meeting links (inboxcalendar.ts urlsIn), the terminal (termlinks.ts), the chat's link list (panellinks.ts
// URL_RE, the Outputs list in Artifacts.tsx), invite links (joinpaste.ts), Slack
// replies (slackview.ts), the messenger channels (server/channels.ts asideUrls), a card's links (server/asks.ts), a
// webhook's links (server/store.ts linksIn), Microsoft's sign-in page (server/msdevice.ts) and a card's link row
// (cardparts.ts linkLine). Outside ASCII the rule is one: punctuation and invisible format marks end an address,
// letters do not (urlChar). Its last ASCII signs are one rule too (urlEnd). Each finder keeps only the signs it never
// takes into an address at all (quotes in the terminal, brackets of a Markdown link). The iPhone and Android ports
// (UrlFind.swift, UrlFind.kt) run the same cases, web/urlfind.cases.json.
// A message's Markdown (marked, in the chat and the local browser's Markdown files) takes both through markedLinkEnd,
// the phones' Markdown through UrlFind (Markdown.swift and Markdown.kt bareLinkEnd), on the cases' "markdown" list.

import { Tokenizer, type MarkedExtension } from 'marked';

/** One character of a web address in running text, for a regex with the u flag: an ASCII sign other than a space, or
 *  any other character that is neither a space, punctuation (`\p{P}`) nor an invisible format mark (`\p{Cf}`). So an
 *  address ends with no space after it at the punctuation of every script (Chinese and Japanese `，。「」`, guillemets,
 *  Amharic `።`, Arabic `،`, Hindi `।`, Tibetan `།`, Armenian `։`, …) and at the direction marks of mixed Arabic or
 *  Hebrew and Latin text, while letters, digits and symbols of every script stay in it. `not` lists the ASCII signs the
 *  finder keeps out on top, as written inside a character class (`<>()`). */
export const urlChar = (not = '') => String.raw`(?:(?![\s\p{Cf}${not}])(?:[!-~]|\P{P}))`;

/** An address found in running text without the signs after it that are not part of it, for every finder above: the
 *  `.` `,` `;` `:` `!` `?` that end a sentence, a quote (`'` `"`), the `*` of plain-text bold and the backtick of code
 *  around it, a `)` or `]` without its opening one (`…/wiki/Mercury_(planet)` and `…?ids[2]=3` keep theirs), and an
 *  apostrophe right after the host with all after it (`https://example.com's page`; a path keeps one,
 *  `…/Schindler's_List`). `md` (the chat's Markdown and the messenger texts) also drops `_` and `~`, as marked's GFM
 *  autolinks do; plain text keeps them, a sign-in or meeting link's token may end in `_`. */
export function urlEnd(url: string, md = false): string {
  url = url.replace(/^([a-z][\w+.-]*:\/\/[^/?#']*)'.*$/is, '$1');
  const end = md ? /[.,;:!?'"*`_~]$/ : /[.,;:!?'"*`]$/;
  const open = (close: string) => (close === ')' ? '(' : '[');
  for (;;) {
    const last = url.slice(-1);
    if (end.test(last)) url = url.slice(0, -1);
    else if ((last === ')' || last === ']') && url.split(open(last)).length < url.split(last).length) url = url.slice(0, -1);
    else return url;
  }
}

const ADDRESS = new RegExp(`^${urlChar()}+`, 'u');

/** marked's bare autolinks ("https://…", "www.…") with the same end: marked's GFM autolink runs to the next space, so
 *  "https://example.com，然后" linked the Chinese comma and the words after it. The address is cut at `urlChar`, its
 *  last signs go by `urlEnd(…, true)`, then marked's own rule reads the shorter one. */
export const markedLinkEnd: MarkedExtension = {
  tokenizer: {
    url(src) {
      const own = Tokenizer.prototype.url;
      const found = own.call(this, src);
      if (!found) return false;
      const cut = urlEnd(ADDRESS.exec(found.raw)?.[0] ?? '', true);
      if (cut.length >= found.raw.length) return found;
      return (cut && own.call(this, cut)) || false;
    },
  },
};
