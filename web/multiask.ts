/** A question card with several questions (ask_user `more`), like Claude's: one question per page ("1 of 3"), radio
 *  buttons or tick boxes, "Other" with a text field, Skip, and ⌘↵ for Next / Submit. All answers go to the agent as
 *  one message. Pure; tested in multiask.test.ts. */

export type AskOption = { label: string; reply?: string; description?: string; kind?: "remind" };
export type AskPage = { question: string; options: AskOption[]; multi?: boolean };
/** One page's state: the picked option indices, the "Other" text (`other` non-null: Other is picked) and Skip. */
export type PageState = { picked: number[]; other: string | null; skipped: boolean };

export const emptyPage = (): PageState => ({ picked: [], other: null, skipped: false });

/** The pages of a card: its own question first (reminders are not answers), then the `more` questions. */
export function pagesOf(ask: { question: string; options: AskOption[]; multi?: boolean; more?: AskPage[] }): AskPage[] {
  const own = { question: ask.question, options: ask.options.filter((o) => o.kind !== "remind"), multi: ask.multi };
  return [own, ...(ask.more ?? []).map((q) => ({ ...q, options: q.options.filter((o) => o.kind !== "remind") }))];
}

/** Picks option `i` (or Other, i = -1): a single-choice page keeps only it, a multi page toggles it. */
export function pickOn(page: AskPage, s: PageState, i: number): PageState {
  if (!page.multi) return i < 0 ? { picked: [], other: s.other ?? "", skipped: false } : { picked: [i], other: null, skipped: false };
  if (i < 0) return { ...s, other: s.other === null ? "" : null, skipped: false };
  return { ...s, picked: s.picked.includes(i) ? s.picked.filter((x) => x !== i) : [...s.picked, i].sort((a, b) => a - b), skipped: false };
}

/** A page counts as answered when it has a pick, a written Other, or was skipped. */
export const answered = (s: PageState) => s.skipped || s.picked.length > 0 || !!s.other?.trim();

/** What one page says: the picks' replies (or labels), the Other text, or "skipped". */
export function pageAnswer(page: AskPage, s: PageState): string {
  if (s.skipped || !answered(s)) return "(skipped)";
  const parts = s.picked.map((i) => page.options[i]).filter(Boolean).map((o) => (o.reply || o.label).trim());
  if (s.other?.trim()) parts.push(s.other.trim());
  return parts.join("; ");
}

const strip = (q: string) => q.replace(/\s+/g, " ").trim();

/** The one message to the agent: each question with its answer. `readAnswerText` reads this text back for a connector's
 *  question: a change here changes that too. */
export function answerText(pages: AskPage[], states: PageState[]): string {
  return pages.map((p, i) => `${i + 1}. ${strip(p.question)}\n→ ${pageAnswer(p, states[i] ?? emptyPage())}`).join("\n\n");
}

/** Reads `answerText` back: the picked option indices per page (none for a skipped one), or null for any other text, also
 *  with a written "Other". */
export function readAnswerText(pages: AskPage[], text: string): number[][] | null {
  let rest = text;
  const out: number[][] = [];
  for (const [i, p] of pages.entries()) {
    const head = `${i ? "\n\n" : ""}${i + 1}. ${strip(p.question)}\n→ `;
    if (!rest.startsWith(head)) return null;
    const [answer] = rest.slice(head.length).split("\n", 1);
    rest = rest.slice(head.length + answer.length);
    const replies = p.options.map((o) => (o.reply || o.label).trim());
    const picked = answer === "(skipped)" ? [] : (p.multi ? answer.split("; ") : [answer]).map((a) => replies.indexOf(a));
    if (picked.includes(-1)) return null;
    out.push(picked);
  }
  return rest ? null : out;
}

/** The message Submit sends for this card (`answerText`): it repeats the questions, so it holds a "?" but answers the
 *  card; never a side question (dock.ts `sideQuestion`). */
export function isPagedAnswer(ask: { question: string; options: AskOption[]; more?: AskPage[] }, text: string): boolean {
  if (!ask.more?.length) return false;
  return text.trim().startsWith(`1. ${strip(ask.question)}\n→ `);
}
