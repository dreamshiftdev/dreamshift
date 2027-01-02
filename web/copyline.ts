/**
 * Copy lines: a paragraph or list item that is only inline code, with an optional "(note)" after it, is text the
 * person copies somewhere (a code, a command, a message to send). The apps show it as its own line with a Copy
 * button on the right. One rule for the web, the iPhone and Android: the cases in copyline.cases.json.
 */
import { chatPathOf } from './chatpath.ts';

export type CopyLine = { code: string; note: string };

const RULE = /^`([^`\n]{1,400})`(?:[ \t]+\(([^\n`]{1,160})\))?[ \t]*$/;

/** The copy line of one paragraph or list item's markdown source, or null. */
export function copyLine(src: string): CopyLine | null {
  const m = RULE.exec(src.trim());
  if (!m || !m[1].trim() || chatPathOf(m[1])) return null;
  return { code: m[1], note: m[2]?.trim() ?? '' };
}
