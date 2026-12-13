// Parses the orchestrator judge's JSON reply into a safe Decision (runner.ts `judge`).
// Pure, tested in decision.test.ts.

export type Decision = {
  action: 'continue' | 'answer' | 'escalate';
  message: string;
  reason: string;
  stuck?: boolean;
  bug?: string;
  card?: boolean;
};

const NO_CLEAR_DECISION = 'The orchestrator gave no clear decision.';

/** Parses the raw judge reply. Only strings are accepted for `message` and `reason`; a `continue` or `answer`
 *  without a non-empty string `message` becomes an `escalate` so the task waits for the person. */
export function parseDecision(text: string): Decision {
  try {
    const d = decisionObject(text);
    if (!d) throw new Error('no decision');
    const message = typeof d.message === 'string' ? d.message : '';
    const reason = typeof d.reason === 'string' ? d.reason : '';
    const stuck = d.stuck === true;
    const bug = typeof d.bug === 'string' && d.bug.trim() ? d.bug.trim().slice(0, 500) : undefined;
    if ((d.action === 'continue' || d.action === 'answer') && !message.trim()) {
      return { action: 'escalate', message: '', reason: reason || NO_CLEAR_DECISION, stuck, card: false, bug };
    }
    return { action: d.action as Decision['action'], message, reason, stuck, card: d.card === true, bug };
  } catch {
    return { action: 'escalate', message: '', reason: NO_CLEAR_DECISION };
  }
}

const isAction = (v: unknown) => v === 'continue' || v === 'answer' || v === 'escalate';

/** The decision object in the reply: the reply itself, or the text from its first `{` to its last `}`, as before.
 *  When braces stand around it ("I checked {the tests}: {...}"), that span is not JSON, so each balanced `{...}`
 *  is tried and the last one with a known action wins. */
function decisionObject(text: string): Record<string, unknown> | null {
  const asObject = (s: string): Record<string, unknown> | null => {
    try {
      const raw: unknown = JSON.parse(s);
      return raw && typeof raw === 'object' && !Array.isArray(raw) && isAction((raw as Record<string, unknown>).action) ? (raw as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const span = text.match(/\{[\s\S]*\}/);
  const whole = asObject(span ? span[0] : text);
  if (whole) return whole;
  let found: Record<string, unknown> | null = null;
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    const end = balancedEnd(text, start);
    const d = end === -1 ? null : asObject(text.slice(start, end + 1));
    if (d) found = d;
  }
  return found;
}

/** The index of the `}` that closes the `{` at `start`, skipping braces inside JSON strings; -1 when it never closes. */
function balancedEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}
