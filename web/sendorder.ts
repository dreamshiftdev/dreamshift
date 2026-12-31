// One task's sends go one after the other, like WhatsApp: a text typed while a voice message or files still upload
// reaches the service after them, so the chat's order is always the order things were sent (optimistic.ts `send`;
// the phone apps do the same: iPhone SendOrder, Android Store.inOrder).
import { plainRefs } from './imagerefs.ts';

/** The longest a send waits for the one before it (a hung upload must not hold every later message). */
export const ORDER_WAIT_MS = 120_000;

/** Run `call` once `prev` settled (failed counts too), or after `waitMs`. */
export async function afterPrevious<T>(prev: Promise<unknown> | undefined, call: () => Promise<T>, waitMs = ORDER_WAIT_MS): Promise<T> {
  if (prev) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([prev.then(() => undefined, () => undefined), new Promise<void>((ok) => (timer = setTimeout(ok, waitMs)))]);
    clearTimeout(timer);
  }
  return call();
}

/** What a send needs of the reply box's files (Attach.tsx `useAttachments`). */
type SendFiles = { uploading: boolean; compose(typed: string): string; settled(): (typed: string) => Promise<string>; clear(sending?: boolean): void };

/**
 * Send a message with its files without waiting for their uploads: the typed text shows at once and the full text
 * (with the file list) follows when the uploads end. Only files, no text: the message shows when they are uploaded, but
 * takes its place in the order now, so a text sent meanwhile goes after it. A failed upload makes `full` throw: the files
 * are back in the box, the send fails and its caller shows the error (#2971).
 */
export function deferSend(files: SendFiles, typed: string, send: (t: string, full?: () => Promise<string>) => void) {
  const uploading = files.uploading;
  const full = files.settled();
  const now = uploading ? '' : files.compose(typed);
  files.clear(uploading);
  if (!uploading) return send(now);
  send(plainRefs(typed), () => full(typed));
}
