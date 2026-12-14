---
paths:
  - "web/api.ts"
  - "web/optimistic.ts"
  - "web/tasksync.ts"
  - "web/Connectors.tsx"
  - "web/Places.tsx"
  - "web/Terminal.tsx"
  - "web/paneltabs.ts"
  - "web/TerminalLazy.tsx"
  - "web/termkeys.ts"
  - "web/LinkPicker.tsx"
  - "web/Artifact.tsx"
  - "web/Attach.tsx"
  - "web/Team.tsx"
  - "web/team.ts"
  - "server/routes/notify.ts"
  - "web/notify.ts"
  - "server/mode.ts"
  - "web/mode.ts"
  - "web/icons.tsx"
  - "web/Logo.tsx"
---

More in `web/`: `api.ts` (calls to the service), `optimistic.ts` (instant UI), `tasksync.ts` (the task list's full loads: after a reconnect until one works, every minute, when the window shows again), `Connectors.tsx` (⇧M), `Places.tsx` (⇧P), `Terminal.tsx` (paste outside the Mac: Ctrl+V, Ctrl+Shift+V and Shift+Insert go to the browser's paste instead of xterm.js's ^V, `termkeys.ts`; right click copies the selection, else pastes; #1827; xterm.js is about 320 kB, so it loads in a chunk of its own the first time a terminal opens: import `TerminalPane` from `TerminalLazy.tsx`, never from `Terminal.tsx`, and take `TermSpec` with `import type`; the shell under Files and Changes: while Files or Changes (or an opened file) shows in a task's right panel and the task has a shell, that shell stays in the lower part of the panel instead of waiting hidden behind its tab: `shellBelow` in `paneltabs.ts` picks it (the one used last, `lastInst`, else the first; Preview and the server browser keep the whole body), `TerminalPane` gets `below`, `size`, `onSize`, `choices`, `onChoose`; its top edge is the divider (drag, ↑ ↓ by 5, double-click for 38; `BELOW_MIN` 15 to `BELOW_MAX` 80, kept in `localStorage` `taskdesk:shell-below`), and with several shells its header lists their names, a click makes that one the shell used last; the Terminal tab itself still takes the whole body; #2886), `LinkPicker.tsx` (L), `Artifact.tsx` (V), `Attach.tsx`, `Team.tsx` + `team.ts` (multiplayer), `notify.ts` (browser notifications), `mode.ts` (texts for Mac or server), `icons.tsx`, `Logo.tsx`.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `web-push`, `server-mode-install`, `media-images`, `first-start-tour`, `setup-checklist`, `task-list-sync`, `bots`.
