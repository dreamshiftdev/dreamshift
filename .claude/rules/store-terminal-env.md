---
paths:
  - "server/store.ts"
  - "server/terminal.ts"
  - "server/linear.ts"
  - "server/env.ts"
  - "server/taskfile.ts"
  - "web/i18n/de/settings.ts"
---

Each task appends to its own event file. A failed append waits for retry in order while other chats can still save their events. The shared task snapshot waits until the pending events are on disk (`server/storeevents.test.ts`).

`server/store.ts`, `terminal.ts`, `linear.ts`, `env.ts`: tasks and events (tasks.json is written at most once a second, without indent, from one kept JSON text per task so a write stringifies only the tasks that changed (`TaskFileCache`; every public path of store.ts marks its task, `storesave.test.ts` checks the file equals a full write; each write also checks a sixtieth of the tasks again as a net); each session's slash-command list is kept once, in memory shared and on disk in `task-commands.json` by hash, `server/taskfile.ts`, tested; the WebSocket's `task` messages carry `commands` only when they changed, `liveTask` in `index.ts`), the embedded terminal, Linear issue status, the session environment. Every session gets `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (`compactEnv` in `env.ts`, 400k, Claude Code's own default from 2.1.334; older versions compacted only near 1M; `TASKDESK_COMPACT_WINDOW` changes it, `off` = Claude Code's default; each person picks 400k or 1M for all their tasks in Settings › AI providers › Advanced (`fullContext` in `settings.ts`), and one task can differ with ⇧K or the `context` action, `Task.contextWindow`, `taskCompactEnv`); the details panel's Context section only shows the size the session uses (`Task.contextUsed`).

The session environment's PATH (`cleanEnv` in `env.ts`): on a server it puts `~/.local/bin` first, then the folder of the Node that runs the service when that is not `/usr/local/bin`, `/usr/bin` or `/bin` (`serviceNodeDir`), then those three. Taskdesk's own `#!/usr/bin/env node` launchers (`codexas.ts`, `codexlocal.ts`) thus run on the service's Node, not on an older `/usr/bin/node` or one without TypeScript support, which failed every Codex turn with `ERR_UNKNOWN_FILE_EXTENSION` (#3429). A server set up with `install-server.sh` runs `/usr/bin/node`, so its PATH is unchanged. Tests: `env.test.ts`, `mode.test.ts`.

Event lists leave memory (idle for `EVENTS_IDLE_MS`, or the least used ones while the loaded files are over `EVENTS_BUDGET`, 96 MB) and are read from their file again when needed. A few indexes stay: `askEvents` (question cards, decision stacks, done and error cards, the same objects as in the list) and `lastEventAt`. The checks over every task and the phone list's preview line (`push.ts` `previewOf`) read only these, so after a restart the first phone list reads no chat file (`server/pushpreview.test.ts`). The start's `recover()` reads each open chat once: `syncAsking` and the check for voice messages left pending run in one pass (`server/recoverreads.test.ts`).

When an event file ends without a newline after a restart, the next event or patch starts on its own line. A complete last record survives, and the reader skips a partial one (`server/storeevents.test.ts`).

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `merge-split-proposals`, `github-star`, `whatsapp`, `first-start-tour`, `settings`, `model-routing`.
