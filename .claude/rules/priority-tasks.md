---
paths:
  - "web/priority.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/Priority.kt"
  - "web/Peek.tsx"
---

Priority tasks (`Task.priority` `{at, until}`, rules in `web/priority.ts`, tested; the iPhone's `TaskItem.isPriority` and Android's `Priority.kt` mirror them): a task the person must not miss (an agent that watches a meeting and brings its questions). ⇧X or ⌘K (timed: 1, 2, 4 h) turns it on, `POST /api/tasks/:id/priority {on, minutes?}` (also on the phone listener). It is pinned at the top of every list with an amber ⚡ and the time left; when it lands in Needs you while another task is open, a pop-up drops in (`web/Peek.tsx`: ⌘J open, ⌘⌥J quick answer to its open card, ⌘⇧J later; the phones have their own banner; while its quick answer has text or focus it stays on that chat and a newer one waits: `peekTop`, `Priority.headsUp`, `PriorityCard.next`, one list of cases for all three: `popup` in `web/priority.cases.json`); its pushes are time-sensitive (`interruption-level`, iOS entitlement `usernotifications.time-sensitive`; Android: the "Priority tasks" channel, `priority`/`urgent` in the FCM data).
