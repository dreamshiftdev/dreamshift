---
paths:
  - "web/Chat.tsx"
  - "web/App.tsx"
  - "web/Stack.tsx"
  - "web/md.tsx"
  - "web/streamsplit.ts"
---

Smooth typing, scrolling and streaming in the desktop app's (web) chat. The phone apps' rules are in `mobile-smooth`.

- The chat's rows are one `useMemo` (`rowsEl` in `Chat.tsx`) over everything they read; typing (the draft is Chat state), the Working line's clock and streamed text do not draw them again (a keystroke in a chat of 200 messages went from about 20 ms to 1 ms). The rows call their actions through `stable` (`RowActions`), which calls the newest version (`latest`), so a row drawn earlier never runs an old one. A new value a row shows goes into `rowsEl`'s dependencies; a new action goes into `RowActions`, `latest` and `stable`.
- The Working line's clock ticks in its own component (`Ticking`), not in Chat's state.
- Streamed text (`delta`) is kept in a ref in `App.tsx` (`streams`) and draws only for the open task, at most once a frame (`showStream`): before, every delta of every working task re-rendered the whole app.
- The agent's text while it writes is drawn by `StreamMd` (`md.tsx`), not `Md`: only the paragraph being written is parsed on each frame; the finished ones before it (up to the last blank line outside a code fence, `splitStreamed` in `streamsplit.ts`, tested) are parsed once when a paragraph ends. Parsing the whole answer (marked, DOMPurify, the copy buttons) on every frame made a long answer slower with each word. The finished message is drawn by `Md` as before.
- The open decision stack card (`StackDock` in `Stack.tsx`) is memoized on `task.id`, the stack event (events keep their object while unchanged, `eventstore.ts`) and a stable close action (a ref to the newest one): the chat draws on every live event and task update while an agent works, and each drew the whole card under the person's scroll. A new value the card reads from its props goes into the memo's compare. Its grace countdown ticks in `GraceCountdown`, not in the card.
