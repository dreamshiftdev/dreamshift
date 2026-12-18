---
paths:
  - "server/codextokens.ts"
  - "server/codextokens.test.ts"
  - "server/codexauth.ts"
  - "server/codexturn.ts"
  - "server/codexcontext.ts"
  - "server/codexfresh.ts"
---

**Codex token broker** (`server/codextokens.ts`, pure shapes in `server/codexauth.ts`; tests `server/codextokens.test.ts`, the turn in `server/codexturn.test.ts`, compaction in `server/codexcontext.test.ts`): a teammate's Codex on a shared ChatGPT sign-in (a grant, `sharedLinux`) runs without a copy of the owner's login. A ChatGPT refresh token can be used once, so a copy that renews itself signs the owner out (and the teammate with them).

- Where: `codexBrokered` in `server/runner.ts` for the app-server turn (`codexTurn`), its reattach after a restart (`codexReattach`, snapshot field `from`), the short app-server calls (`codexAppServer`: context, boundary, rewind, fork) and `/compact` (`compactCodex`). They run as the teammate in their folder `~/.codex-accounts/shared-<owner's Linux user>[-<account>]` (the wrapper's `--account`, no `--shared-from`). Only the `codex exec` transport (`TASKDESK_CODEX_TRANSPORT=sdk`, or the fallback when the app-server cannot start) still copies; `server/codexfresh.ts` keeps that copy younger than Codex's own 8 days.
- No copy: before the first brokered start per folder, and again after an exec turn copied (`copyMade`), `ensureNoCopy` removes `auth.json` there as the teammate (`dropCodexCopy` in `server/providers.ts`). When that fails, the turn takes the copy path.
- The token: `initialize` with `experimentalApi: true`, then `account/login/start` type `chatgptAuthTokens` with the owner's access token, ChatGPT account id and plan (`readCodexTokens` in `server/providers.ts`, read as the owner, kept up to 10 min, renewed first when it expires within 5 min). Codex keeps no file in this mode. When Codex asks for a new one (`account/chatgptAuthTokens/refresh`, e.g. after a 401), `tokenRefreshAnswer` renews the owner's own login (`renewNow` in codexfresh.ts: Codex's own refresh as the owner, one renewal per login at a time, shared with the hourly round; a second request within 60 s only reads the file again) and answers with the new token. A login that is gone answers an error and fails the turn ("its owner needs to sign in to ChatGPT again"); a refused external login fails the turn too (no fallback to a copy). An app-server without the method (`-32601`) is `AppServerUnavailable`: exec.
- Plan limits still read: the owner's status check runs as the owner (`providerStatus`), and `account/rateLimits/read` works in this mode.
- Never a token in a log, an event or an answer to the apps: the broker keeps it in memory; each renewal is a `renewed`/`renew_failed` row in the sign-in log with `detail.by: 'broker'`.
