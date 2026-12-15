---
paths:
  - "server/activity.ts"
  - "server/activity.test.ts"
---

`server/activity.ts`: activity rows, one quiet pill in the chat (`ChatEvent` kind `activity`: `act`, `text`, optional `ref` link to another task, `who`) for what changes a task without a message: split and Keep together (in both tasks), merge and Keep separate, a card the agent closed, account/model/place switches, schedule, reminder, archive, rename, and another task's agent acting on it (`byOf`: the tool calls carry `via`, the task whose agent asked, also in single-user mode). Web `ActivityRow` in `web/Chat.tsx`, iPhone `ActivityRow` in `ios/Taskdesk/TaskDetailView.swift`; tests `server/activity.test.ts`.

A title cut at its limit (rename, `set_title`, a reminder's or scheduled run's title, a WhatsApp task, an Inbox conversation's session, a brought-in session, a webhook's task, a report taken to GitHub) and every other text cut for the task list (an archived task's prompt and brief, a webhook's payload, the summary, the Now line) uses `clip` of `web/imagerefs.ts`: never half an emoji, which Node writes as a lone `\ud83d` that the iPhone's JSON decoder refuses for the whole answer. Tests in `server/activity.test.ts`, `server/tasklist.test.ts` and `server/webhooks.test.ts`.
