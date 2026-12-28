// Markdown marks out of a line of text, for one-line previews: a folded card's title (dock.ts) and the hover peek
// (Peek.tsx). Pure; the cases of headline.cases.json, which the iPhone and Android run too.

// A code span stays as it is; a link (or an image) becomes its text, which may hold code: [`user_id`](url).
const LINK_OR_CODE = /(`[^`\n]*`)|!?\[((?:[^\[\]`\n]|`[^`\n]*`)*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g;

// Emphasis: a pair of `_`/`__` or `*`/`**`/`***` around text, not inside a word. A `*` of the text itself
// ("*.tmp", "s3:*", "0 9 * * 1-5", "src/**/*.ts") has no pair and stays.
const UNDER = /(^|[^\p{L}\p{N}_])(__?)(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}_])/gu;
const STARS = /(^|[^\p{L}\p{N}*])(\*{1,3})(?=[^\s*])(.+?)(?<=[^\s*])\2(?![\p{L}\p{N}])/gu;
const unpair = (s: string, re: RegExp): string => {
  const t = s.replace(re, "$1$3");
  return t === s ? s : unpair(t, re);
};

/** `text` without `*`/`_` emphasis, a list's mark (`*`, `-`, `+`), lone backticks, and a link as its text. An underscore inside a name
 *  (`parse_date`, `MAX_RETRIES`) and a `*` without its pair (`*.tmp`) are not marks, as in Markdown itself, and stay.
 *  Inline code keeps every sign it holds, only its backticks go: `` `__init__.py` `` reads "__init__.py",
 *  `` `**kwargs` `` "**kwargs". */
export function noMarks(text: string): string {
  return text
    .replace(/^[ \t]*[*+-][ \t]+/gm, "")
    .replace(LINK_OR_CODE, "$1$2")
    .split(/(`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part.slice(1, -1) : unpair(part.replace(UNDER, "$1$3"), STARS).replace(/`/g, "")))
    .join("");
}

/** Each line of a Markdown text with text in it, plain: heading and quote marks only at a line's start ("#4512" and
 *  "a > b" keep theirs), emphasis and backticks out (`noMarks`). "## Ship **it**" reads "Ship it". */
export function plainLines(md: string): string[] {
  return md
    .split("\n")
    .map((l) => noMarks(l.replace(/^\s*(?:>\s*|#{1,6}(?:\s+|$))*/, "")).trim())
    .filter(Boolean);
}
