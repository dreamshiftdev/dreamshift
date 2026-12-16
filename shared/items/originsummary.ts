// The one-line summary of a message an automation sent (the folded Automation row). Pure; the phone apps port it
// (iOS `AutomationRow.summary` in NoteRow.swift, Android `AutomationSummary` in NoteRow.kt) and all three run
// shared/items/originsummary.cases.json.
//
// The first line that is not blank. A prompt that opens with Taskdesk's bracketed header for the agent
// ("[Taskdesk Inbox: a round of 10 conversations with new messages.] Work through each…") shows the header's words
// instead, without the brackets: "A round of 10 conversations with new messages." When the bracketed preamble fills
// the whole first line and another line follows (e.g. a fresh scheduled run or care repair preamble), the summary is
// that next non-blank line. The opened row keeps the whole text.

const HEADER = /^\[Taskdesk(?: [^:\]\n]{1,40})?:\s*([^\]\n]*)\]/;

/** When a bracketed preamble contains internal instructions after the first sentence, keep only that first sentence. */
function firstSentence(s: string): string {
  const i = s.indexOf('. ');
  return i > 0 ? s.slice(0, i + 1) : s;
}

export function automationSummary(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = lines[0] ?? '';
  const m = HEADER.exec(first);
  if (!m) return first;
  if (m[0].length === first.length && lines.length > 1) return lines[1];
  const inner = firstSentence(m[1].trim());
  if (!inner) return first;
  return inner.charAt(0).toUpperCase() + inner.slice(1);
}
