---
paths:
  - "server/codexfresh.ts"
  - "server/codexfresh.test.ts"
  - "deploy/taskdesk-as"
---

**Own Codex logins stay fresh** (`server/codexfresh.ts`, tested in `server/codexfresh.test.ts`): a ChatGPT refresh token can be used once, and Codex renews a login itself once its `last_refresh` is 8 days old. A teammate's turn on a shared sign-in runs on a copy of the owner's `auth.json` (`deploy/taskdesk-as --shared-from`, copied before each turn). If that copy renewed, the owner's original would hold a used refresh token: the owner is signed out, and the teammate too once the next turn copies the used token back. So every hour (first 5 min after the start) the service checks each person's own Codex logins (`loginFileFacts`) and renews the ones whose last renewal is `FRESH_DAYS` (6) old or older through Codex's own refresh (`renewCodexLogin` in `server/providers.ts`: `codex app-server` `account/read` with `refreshToken: true`, as the person), one at a time. Copies then always start younger than 8 days and never renew. Each renewal is a `renewed` or `renew_failed` row in the sign-in log (`detail.by: 'codexfresh'`, `ageDays`). API-key logins and logins without a refresh token are left alone. The login rework replaces this with a central token broker (no copies).
