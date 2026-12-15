---
paths:
  - "server/cardwatch.ts"
  - "server/cardwatch.test.ts"
---

`server/cardwatch.ts`: cards that close by themselves once the step they wait for worked (docs/cards.md "Cards that close by themselves"). The runner checks every open watched card every 10 s, then every 30 s and 60 s (`checkEvery`), for 3 h (`WATCH_MS`); `watchDeps` in `server/runner.ts` gives the real reads. A positive check marks the card `watch.done`, answers it and sends the agent a note; the card's own button stays.

- Agent-given: `watch` (a command run as the card's owner, `runGate`) and `browser` (server: the task's server-browser tab left the sign-in pages, `browserStep`).
- Derived (`deriveWatch`, stored as `watch.derived` with `owner`): only when the agent gave neither, only for tasks on this machine (no `place`), never for a card with `fields`, `more`, `input`, `offer`, `multi` or `approval`. Each fires only on a positive check, never on the card's mere age or on a state that was already good when the card came up:
  - `secrets`: a `taskdesk secret set NAME` command on the card (not `where: mac`) → the owner's key NAME (service taskdesk) has `updatedAt` at or after the card (`findSecret`, the key store's list; never a value, never a read that asks or notes a use).
  - `connectors`: a link to `#/settings/connector-<name>` or a `taskdesk login|gateway login|add <name>` / `taskdesk github login` command names them; a link to `#/settings/connectors` or sign-in words (`SIGNIN_WORDS`) mean "the connectors the card's text names" (whole word). Fires when each connector seen not working (or missing) while the card was open works now, or when one of its keys was stored after the card. Shared server only (`gatewayStatus` as the owner, `summarize` of logins.ts); elsewhere null (no watch).
  - `providers`: a link to `#/settings/accounts`, sign-in words or a non-Taskdesk command on the card. Matched by name (`Provider.name`, the kind's label) or by command (`commandKey`: binary + first argument against the provider's sign-in commands, `providerStatus`). Fires when each matched provider seen not ready is ready now. Generic for every provider kind.
  - `page` (server): an https link on the card that is a sign-in page (`signInPage`). Like `browser`, but it arms only when the task's tab was on that link's own site (`browserStep` `armHost`).
- Progress (armed connectors and providers, browser states) is memory only: after a restart a watch starts unarmed again, which can only miss, never answer early.
- After a handover (owner changed) neither a command nor a derived watch runs.
- ask_user's answer tells the agent what Taskdesk watches by itself; the `watch` description and the agent prompt (`server/prompts.ts`) still ask for `watch` whenever a command can tell.
- Tests: `server/cardwatch.test.ts` (each derived case positive and negative, no derived watch beside an agent's one, handover).
