// When the open app loads a new UI build by itself (App.tsx, "A new UI build"): never under the person's hands.

/** What the page is doing at the moment a new build is ready. */
export type ReloadState = {
  /** The window is in the background: hidden, or another window has the focus. */
  away: boolean;
  /** Milliseconds since the last key, click, move or wheel. */
  idleMs: number;
  /** The focus is in a field other than a chat's reply box (New task, a card's field, Settings, the terminal, a
   *  preview), or an overlay (a menu, a dropdown) is open. */
  field: boolean;
  /** A chat's reply box is open, or its text area has the focus. */
  reply: boolean;
  /** A reply box holds something the reload would lose or move: text, files, a dictation on its way into it. */
  replyHeld: boolean;
  /** A voice recording or its transcription runs (it lives only in this page). */
  voice: boolean;
};

/** Whether the page loads the new build now. A field or a recording always waits. An open reply box waits in front of
 *  the person, and gives way in the background while it holds nothing: the box stays open after a send and has the
 *  focus, so a window left on that chat kept its old build (and all its memory) for days. Everything else loads in the
 *  background, or after `idleLimit` without input. */
export function reloadNow(s: ReloadState, idleLimit: number): boolean {
  if (s.field || s.voice) return false;
  if (s.reply) return s.away && !s.replyHeld;
  return s.away || s.idleMs > idleLimit;
}

// The reply boxes on screen tell whether they hold something (Chat.tsx); App reads it when a build is ready.
const held = new Set<object>();

/** Marks one reply box as holding something (`on`) or not. Returns the cleanup for when the box goes. */
export function holdReply(on: boolean): () => void {
  const mine = {};
  if (on) held.add(mine);
  return () => void held.delete(mine);
}

/** Whether any reply box on screen holds something. */
export const replyHeld = () => held.size > 0;
