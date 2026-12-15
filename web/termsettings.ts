// A sign-in terminal (GitHub's device code) shows as a sheet over the chat (web/Terminal.tsx), which prints
// "your one-time code: XXXX-XXXX". Settings is a fixed page over the whole window with its own Tab trap when it
// shows full screen (web/Settings.tsx), so a terminal started from it would open behind the page and its buttons
// would be unreachable: the page closes at once and comes back when the terminal ends — the pattern of the account
// dialog (`reopenAccounts` in web/App.tsx, `startTermFromSettings`). Two decisions, kept pure and tested here.

import type { SettingsId } from "./Settings.tsx";

/** The page to remember before a terminal starts from Settings, or null (nothing open, or beside the chat:
 *  there the sheet shows in the chat column and the page stays). */
export function closePageForTerm(section: SettingsId | null, beside: boolean): SettingsId | null {
  if (!section || beside) return null;
  return section;
}

/** What to open again when the terminal ends: the remembered page, unless the person opened Settings meanwhile
 *  (never stomped). One-shot: the caller drops what it remembered, whatever this returns. */
export function reopenPageForTerm(saved: SettingsId | null, onSettings: boolean): SettingsId | null {
  if (!saved || onSettings) return null;
  return saved;
}
