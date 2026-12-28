---
paths:
  - "web/undo.ts"
  - "web/undoapi.ts"
  - "web/undo.cases.json"
  - "ios/Dreamshift/NewChatUndo.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/NewChatUndo.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/SettingsUndo.kt"
---

Undo: on the web one history for the whole app (`web/undo.ts`, tested): Z (and the toast's Undo) takes back the newest step, again and again, up to `UNDO_MAX`. Every action a person takes records one step: with its inverse (`record`, `undoable`), or with why it cannot be taken back (`recordCant`), so Z never silently does nothing. Calls of `web/api.ts` record their step through the one table in `web/undoapi.ts` (`withUndo`); an inverse that runs other calls wraps them in `quiet` so taking a step back adds none. The phone apps have no history: the action's toast carries Undo for 6 s (iPhone `Store.show(_:undo:)`, Android `Store.Toast(undo =)`; Z on a hardware keyboard runs it), with the same steps where the phones have the action (settings changes: Android `SettingsUndo.kt`).

A chat just made (New chat, a fork, a hired Bot, a to-do handed to an agent, the agent that frees up the computer, the chat that connects a connector, the setup chat) is taken back by deleting it, on every app with one rule: only while it has no work in it yet (`chatWentOn`: an answer, a card, a fold or a second message; in a fork only what comes after its "Forked from" line, found by the line's `labelKey`, which the server sets with `forkedFromNote` in `shared/items/noteitem.ts`, never by matching the English text), read on the service's copy of the chat (`GET /api/tasks/:id/events`); else it says "The chat has work in it now. Delete it from its menu." and keeps it. The web runs it in `undoNewChat`; the phones in `NewChatUndo` (iPhone `NewChatUndo.swift` with `Store.newChatMade`/`undoNewChat`, Android `NewChatUndo.kt` with `Store.newChatMade`/`undoNewChat`; screens outside the Store reach it through `NewChatUndo.made`). The rule's cases are `web/undo.cases.json`, run by `web/undo.test.ts`, the iPhone's `NewChatUndoTests` and Android's `NewChatUndoTest`: change the three together. Undo of a new chat gives its text back into New chat and opens it (web `bringBack`, iPhone `waitingDrafts` + `reopenNewChat`, Android `waitingDrafts` + `newChatAgain`); Undo of a fork opens the chat it came from. The setup chat that was already working (`reused` from `POST /api/setup-items/agent`) is never deleted. The toast texts are the web's (`web/i18n/*/undo.ts`) in the phones' catalogs too.

See also: `.claude/rules/side-chats.md` (the server's undo record of a task), docs/cards.md (Undo of a card's answer and of a decision stack's pick).
