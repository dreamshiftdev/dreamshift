// Check the original fields before saving a held send or sending directly. Replies and forwards use the draft limit.
export type ComposeFields = { to?: unknown; cc?: unknown; bcc?: unknown; subject?: unknown; text?: unknown };
/** Fields longer than this are refused, never cut: a cut address could be another real address. */
export const COMPOSE_MAX = { line: 4000, subject: 500, text: 50_000 };
export const REPLY_MAX = { line: 2000, text: 20_000 };
export function sendTooLong(kind: 'compose' | 'reply', f: ComposeFields): string | null {
  const max = kind === 'compose' ? COMPOSE_MAX : REPLY_MAX;
  const len = (v: unknown) => (typeof v === 'string' ? v.length : 0);
  if (len(f.to) > max.line || len(f.cc) > max.line || (kind === 'compose' && len(f.bcc) > max.line)) return 'Too many recipients in one field.';
  if (kind === 'compose' && len(f.subject) > COMPOSE_MAX.subject) return 'The subject is too long.';
  if (len(f.text) > max.text) return kind === 'compose' ? 'The text is too long for one mail.' : 'The text is too long for one message.';
  return null;
}
