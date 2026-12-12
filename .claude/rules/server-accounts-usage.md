---
paths:
  - "server/serveraccounts.ts"
  - "server/serveraccounts.test.ts"
  - "server/usage.test.ts"
  - "ios/Taskdesk/UsageView.swift"
---

`server/serveraccounts.ts`: server mode's Claude accounts (`TASKDESK_ACCOUNT_<LABEL>_TOKEN`), the active one per new session and the switch at a usage limit or an account problem, and the account check (a one-token request whose `anthropic-ratelimit-unified-*` headers give the 5-hour and weekly usage; a weekly window without any 5-hour header means Claude reports no 5-hour limit for the account (also Pro/Max-priced ones, also right after use; never shown as 0 %), and `TASKDESK_ACCOUNT_<LABEL>_PLAN=Ultra` says it too: `usage.noFiveHour` (`shownUsage`), then only the weekly bar shows; pure functions, tested in `serveraccounts.test.ts` and `usage.test.ts`). Usage caps (multiplayer): an account's owner or an admin sets a cap per window (5 h, week, %) in ⇧A (`POST /api/accounts/:id/cap`, `RegAccount.cap`); `regUsable` skips an account at or past its cap until that window resets (`overCap`), so tasks move to the next account and, with every account past its cap, wait like at a limit; `checkCappedAccounts` (runner `tick`) keeps capped accounts' usage fresh. The iPhone shows them (along with other providers from read-only `GET /api/providers`: Google Antigravity, OpenAI Codex, OpenRouter, …) in `ios/Taskdesk/UsageView.swift`.

A registry that does not read is kept, never saved over (#1639). Only a missing `<data>/accounts.json` starts empty; any other read or parse error makes `loadRegistry` throw. `registry()` in `accounts.ts` logs it once and goes on with an empty registry in memory, so `syncFromEnv` still gives the env accounts and tasks keep running. Until the file is fixed and the service restarts, `regSave` writes nothing and logs why, `planTokenOf` gives null and the Usage page counts no Claude subscription. `writePersonOrder` does the same for a person's `people/<id>/settings.json`: only a missing file is a first setting, any other error refuses the reorder or switch with the reason. Tests: `server/settings.test.ts`, `server/mode.test.ts`.
