---
paths:
  - "scripts/chat-canary.mjs"
  - "scripts/chat-canary-lib.mjs"
  - "scripts/chat-canary-lib.test.mjs"
  - "scripts/chat-canary.scenarios.json"
  - "scripts/chat-canary-nightly.sh"
  - "scripts/chat-canary-gate.mjs"
  - "shared/contracts/validate.ts"
---

The chat canary (docs/chat-canary.md is the spec): the chat scenarios of `scripts/chat-canary.scenarios.json` (text, images and files in, question cards with one pick + note, several picks, a written answer, a question on an option, a done card's next step, media out, a model switch) run against the real models through a test instance of the checkout, one chat per engine, with the apps' own calls (`/reply` with `askId`/`note`, `/explain`, `/next`, `/model`, `/api/upload`, `/media`). `scripts/chat-canary.mjs` starts the instance (own data folder and home, every outside channel off, never the service's sockets, fallback switch modes `ask` so a limit never moves a chat to another provider), signs it in from `CANARY_CLAUDE_TOKENS`, `CANARY_CODEX_HOMES`, `CANARY_AGY_HOMES`, `CANARY_OPENROUTER_KEY`, and writes `report.md` + `result.json`. The rules are pure in `scripts/chat-canary-lib.mjs` (tested): the open card uses the apps' own `askIsOpen` (web/dock.ts) and a pick is sent like the dock sends it (`combineReplies`, `withNote` from web/dock.ts, the file list from web/imagerefs.ts), so a change there changes the canary too. A used-up plan is skipped, never red (`capacityReason`, `noCapacity`). Every event's `item` is checked against the ChatItem contract (`shared/contracts/validate.ts`, shared with `server/engines/replay.test.ts`). `scripts/chat-canary-nightly.sh` is the nightly entry: a fresh worktree of the ref, the lockfile's dependencies, sign-ins from the key store and `~/.config/taskdesk/chat-canary.env` (machine paths stay out of the repo), reports in `~/.taskdesk/chat-canary/<run>` and `latest`. `scripts/chat-canary-gate.mjs` is the cheap gate (`gateDecision` in `chat-canary-lib.mjs`) for the nightly Taskdesk check: skips green runs with no open `chat-canary` issue, wakes on red, missing/stale (> 26 h), or open issues to close. Every chat bug a scenario could have caught gets one.
