---
paths:
  - "web/keyhints.ts"
  - "web/KeyHint.tsx"
---

Shortcut hints (like Superhuman): a mouse click on a main action that has a key (Archive, Later, the mic, New task, Reply, Ask, Stop, a card option, Undo, Next task, All keys) may show a small pill "Next time: E to archive" for 2.6 s in the toast's place (below a toast). Buttons opt in with `data-hint="<id>"` (`data-hint-key` when the key varies); rare by design: one hint per 5 min, the same one once a day and five times in all, none once that key was used 3 times. Rules `web/keyhints.ts` (tested), pill `web/KeyHint.tsx`; off with Settings › Sessions › "Shortcut hints" or ⌘K (this device).

The one-time hint for asking about an option (`OptionQuestionHint` in `web/Chat.tsx`, see `cards-web.md`) uses the same setting and its own seen flag in `web/keyhints.ts`, independent of the shortcut pill's cooldown.
