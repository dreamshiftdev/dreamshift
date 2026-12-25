// What markup inside Markdown text may not bring along (md.tsx). A person's message, an agent's reply, a card and a
// Markdown file are all drawn by the same component, and some of that text comes from outside: a webhook delivery (a
// pull request's body), a teammate's message, a cloned repository's README. Markup in it must stay inside its message.
// DOMPurify's own list keeps `style`, `class`, <style> and <form>: enough to lay a link over the whole window
// (`position: fixed`, or one of the app's own class names such as `lightbox`), to hide the sidebar and the reply box,
// or to post what a person types to another site.
import { Marked } from 'marked';
import { twoTildes } from './strike.ts';

/** Elements that are dropped; their text stays. */
export const FORBID_TAGS = ['style', 'form', 'button', 'textarea', 'select', 'dialog'];

/** Attributes that are dropped on every element. `overflow` and `transform` let an <svg> draw over the whole window
 *  (overflow="visible" with a large shape, transform="scale(80)"), `role="dialog"` turns a card's keys off (Stack.tsx). */
export const FORBID_ATTR = ['style', 'overflow', 'transform', 'role'];

/** The chat's own chips, which Chat.tsx writes into a message's text (`withRefChips`): an image and a picked element. */
const CHIPS = new Set(['img-ref', 'pick-ref', 'pick-ico']);

/** The class names markup in a message keeps: a code block's language (`language-bash`, written by marked and read by
 *  shellblock.ts) and the chat's own chips. Every other class name is the app's and stays the app's. */
export function keptClasses(value: string): string {
  return value
    .split(/\s+/)
    .filter((c) => /^language-\S+$/.test(c) || CHIPS.has(c))
    .join(' ');
}

/** The one form control a message keeps: the check box of a task list (`- [ ]`). */
export const keptInput = (type: string | null) => type?.toLowerCase() === 'checkbox';

/** The tags people write to format Markdown (a README, a pull request's body). Every other one is what the text talks
 *  about (`<title>`, `Array<string>`, `<your-api-key>`) and shows as written: as markup it, and often all text after it,
 *  would be gone. */
const FORMATTING = new Set(
  ('a b blockquote center code dd del details div dl dt em h1 h2 h3 h4 h5 h6 i ins kbd li mark ol p picture pre s small span ' +
    'strong sub summary sup table tbody td tfoot th thead tr u ul').split(' '),
);

/** A comment, a whole tag (1: its name, with the "/" of an end tag, 2: its attributes) or any other "<". */
const MARKUP = /<!--(?:(?!<!--)[\s\S])*?-->|<(\/?[a-z][a-z0-9-]*)((?:\s(?:"[^"]*"|'[^']*'|[^'"<>])*)?\/?)>|</gi;
const asText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The start and end tags ("details", "/details") in the text being drawn, without those in its code. */
let tags = new Set<string>();
/** Formatting needs both its tags: a lone `<details>` would fold the rest of the message away. */
function isFormatting([all, tag, attrs]: RegExpMatchArray): boolean {
  if (!tag) return all.startsWith('<!--');
  const name = tag.toLowerCase().replace('/', '');
  return /^[bh]r$/.test(name) || (/^(img|source)$/.test(name) && /\ssrc(set)?\s*=/i.test(attrs)) || (FORMATTING.has(name) && tags.has(name) && tags.has(`/${name}`));
}

const md = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    // A line that starts with a tag shown as text is a paragraph (undefined), not a block of HTML: that has no Markdown,
    // and for <script> or <textarea> it runs to the end of the text. `false`: marked's own rule.
    html(src) {
      const first = /^ {0,3}</.test(src) && src.matchAll(MARKUP).next().value;
      return first && !isFormatting(first) ? undefined : false;
    },
  },
  renderer: { html: ({ text }) => text.replace(MARKUP, (...m) => (isFormatting(m as unknown as RegExpMatchArray) ? m[0] : asText(m[0]))) },
  // marked leaves the text after a <script> or <pre> unescaped, up to its end tag.
  walkTokens: (token) => {
    if (token.type === 'text') token.escaped = false;
  },
}, twoTildes);

/** A message's Markdown as HTML for the sanitizer (md.tsx): formatting tags stay markup, every other tag is text. */
export function markdownHtml(text: string): string {
  tags = new Set([...text.replace(/(`+)[\s\S]*?\1/g, ' ').matchAll(/<(\/?[a-z][a-z0-9]*)/gi)].map((m) => m[1].toLowerCase()));
  return md.parse(text, { async: false });
}
