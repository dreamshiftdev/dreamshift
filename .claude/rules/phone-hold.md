---
paths:
  - "server/phonehold.ts"
  - "server/phonehold.test.ts"
  - "server/phoneholdrelay.test.ts"
  - "server/push.ts"
---

Phones wait while their person uses Taskdesk on a computer, when the person turned that on (`server/phonehold.ts`, pure, tested; the watcher in `server/push.ts` `startPush`): a task that lands in Needs you shows in the window the person works in (the list, its sound, the window coming forward), so its notification goes to their phones only once they stopped. "Uses" is the signal `clipboard_set` already has: a click or a key in a Taskdesk window, the desktop app (Mac, Windows, Linux) or a browser (`windowsOf` in `clipboard.ts`, reported with `POST /api/clipboard/here` at most every 15 s); a person counts as at the computer for `DESK_IDLE` (2 min, never longer than `WINDOW_RECENT`) after the last one. `deliver` in `startPush`: after the usual 2 s the browsers get their Web Push as before; `holdWaits` says per person how long their phones still wait (`holdLeft`), `holdPlan` who gets it now and when to look again, and `notifyTask`'s `part` sends to those phones only (`browsers: false` at a look again). A look again starts from the task as it is then: when it left Needs you meanwhile (answered, archived, put into Later) nothing is sent; when the person is still at the computer it waits on. A notification is only ever late, never lost: what waits is kept in `<data>/push-held.json` (`heldOf`), and after a restart of the service (which forgets who uses a window) each entry is looked at again after `DESK_IDLE`. Never held (`mayHold`): an approval (the phone itself answers it) and a priority task; a person whose settings do not read is not held either (`holdOn`). Only a task's own notification waits: to-do reminders, account notices, Face ID requests (`notifyVault`) and the clipboard's push come as before, and so do the retraction and the badge when the task leaves Needs you (`retractTask`).

The person's switch: Settings › Notifications › "Hold phone notifications while you use Taskdesk on a computer" (`phoneHold` in `settings.ts`, off by default (on only when the person turned it on, so nobody's notifications change by themselves), each person's own; `POST /api/settings {phoneHold}`; ⌘K "Hold phone notifications: on / off"; in `SETTINGS_INDEX` and in `web/settings.cases.json`, where the phone apps are `later`: their Notifications page does not show it yet).

Tests: `server/phonehold.test.ts` (the rules, and the watcher on the test runner's clock with a sender of its own, `startPush(send)`); `server/phoneholdrelay.test.ts` (the watcher with the real sender, `notifyTask`, through the relay Worker in memory to a fake Apple, like `pushrelay.test.ts`: what the phone opens with its key, and when; the test only keeps the sender's promises to know when a send has left, so it needs no waits).

See also: `phone-listener-ios-push`, `clipboard`, `web-push`, `settings-parity`.
