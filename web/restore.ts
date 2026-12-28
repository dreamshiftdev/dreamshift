// Queued Edit and Rewind put the message back into the composer as text, a quote and file tiles.
import { splitAttachments } from './imagerefs.ts';
import { splitPicks } from './picker.ts';
import { splitQuote } from './quote.ts';

export function splitForRestore(raw: string) {
  const { body: typed, files: paths, refs } = splitAttachments(raw);
  const images = [...refs.entries()].sort((a, b) => a[0] - b[0]).map(([, path]) => path);
  const others = paths.filter((p) => !images.includes(p));
  const files = [...images.map((path) => ({ path, image: true })), ...others.map((path) => ({ path, image: false }))];
  // Keep a pick-only message, but never fall back to the file list when the caption is empty.
  const { quote, body } = splitQuote(splitPicks(typed).body || typed);
  return { body: body.trim(), quote, files };
}

type Row = { id: string; kind: string; hidden?: unknown; uuid?: string; by?: string; person?: string };
/** The messages Claude Code got as one with `ev`. Send now on a later queued message sends the ones queued before it
 *  with it, and a message sent after a Stop goes with the ones kept queued: all their rows get the one uuid of that
 *  message (`Inbox.add` in server/runner.ts), so the session has no point between them. `cut`: the first, where a
 *  rewind or a fork at any of them cuts. `own`: those of whoever wrote `ev` (not Dreamshift's note or a teammate's
 *  message sent with them), in chat order, for the reply box. One rule for the service (rewind, its preview, fork) and
 *  the web's fork. */
export function sentAsOne<E extends Row>(list: readonly Row[], ev: E): { cut: Row; own: E[] } {
  const group = ev.uuid ? list.filter((e) => e.kind === 'user' && !e.hidden && e.uuid === ev.uuid) : [];
  const own = group.filter((e) => e.by === ev.by && e.person === ev.person) as E[];
  return { cut: group[0] ?? ev, own: own.length ? own : [ev] };
}
