---
paths:
  - "web/ChatFind.tsx"
  - "web/find.ts"
---

⌘F in a task: `web/ChatFind.tsx` (the find bar over the chat; CSS Custom Highlight API, no DOM changes; starts at the newest match, ↵ older, ⇧↵ newer, opens folded `<details>`), pure parts in `web/find.ts` (tested); App sends `OPEN_FIND` on ⌘F/Ctrl+F while a task is open.

The sidebar's task search (`byTab` in `web/App.tsx`) folds text the same way (`fold`, `hasFolded` in `web/find.ts`): a Turkish İ or ı counts as i, so "istanbul" finds a task titled "İstanbul" (plain `toLowerCase` makes İ two characters, i + a dot). A letter with an accent counts as the letter alone, in ⌘F and in the sidebar: "reuniao" finds "reunião", "cafe" finds "Café". `fold` keeps the text's length (offsets of the highlights stay right), so a letter that is not one character without its marks (ß, Ø, a lone combining mark) stays as it is.
