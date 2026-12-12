---
paths:
  - "ios/Taskdesk/Store.swift"
  - "ios/Taskdesk/Theme.swift"
  - "ios/Taskdesk/MediaViewer.swift"
  - "ios/Taskdesk/TaskDetailView.swift"
  - "ios/Taskdesk/Markdown.swift"
  - "ios/Taskdesk/Dock.swift"
  - "ios/Taskdesk/VoiceOutbox.swift"
  - "ios/Taskdesk/TaskListView.swift"
  - "ios/Taskdesk/TaskdeskApp.swift"
  - "ios/Taskdesk/Issues.swift"
  - "ios/Taskdesk/Todos.swift"
  - "ios/Taskdesk/API.swift"
  - "server/mobile.ts"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/Markdown.kt"
---

Smooth scrolling and typing in the phone apps. The iPhone chat is a plain `VStack` (not lazy, see the comment in `TaskDetailView.body`), so every redraw of `TaskDetailView` reaches up to 60 messages. Rules that keep it smooth:

- A `@Published` value fires `objectWillChange` on every set, also with the same value, and every screen that observes the `Store` (the open chat too) redraws. The polls (`Store.refresh` every 4 s, the chat's `load` every 2.5 s, `VoiceOutbox.settle`) set a value only when it changed (`if error != nil { error = nil }`). `Store.listAt` is not `@Published`: it changes on every poll and what the views show from it changes only with `updating` or `offline`.
- Shadows go on a shape, never on a view with content: `raisedCard` puts its shadow on the background's rounded rectangle. A `.shadow` on the whole card is drawn from every line of text inside, in an extra pass on each frame of a scroll.
- Images are decoded before they show (`MediaCache.image`: `byPreparingForDisplay()`): a `UIImage(data:)` decodes on the main thread when first drawn, a hitch in the middle of a scroll.
- Nothing that changes on every scroll frame goes into `@State` of the chat: the open card's place is kept as the Bool `cardInSight` (`onGeometryChange` gives a Bool), not its y.
- The chat's rows are `.equatable()` (`EventView`, `FoldedCard`, their `==` beside them): typing into the reply box, a poll or a card's change redraws only the rows that changed. Their closures are new on every redraw but act the same for the same message, so `==` compares only whether there is one. A new field that changes what a row shows goes into its `==`.
- `Markdown.blocks` and `Markdown.inline` cache by text (NSCache), so a redraw never parses a message again. Android does the same with `remember(text)` in `Markdown` (its chat is a `LazyColumn` and its `StateFlow`s skip equal values, so the rest does not apply there).
- `WorkWave` (the working dots) is a Core Animation animation per dot (`.repeatForever`, `WaveDot`), so no view body runs while it waves; each dot starts at its next moment on the wall clock (`RowWave.wait`), so every wave on screen is in step (1.6 s, a dot every 0.2 s). Reduce Motion: still dots. `RunTime` ticks on whole seconds of the clock, so all rows step together.
- The task list (iPhone): the Store's derived lists (`needsInput`, `working`, `workflows`, `reminders`, `archived`, `pinnedTasks`, `listed`, `todos`, `doneTodos`, `todoEntries`, `task(id)`) are cached in `Store.Lists`, cleared when `tasks`, `me`, `who`, `people` or `ownTodos` change and made again when older than `listsFresh` (30 s: priorities and a Bot's wake-up depend on the clock). `publish()` sets `tasks` only when the list really changed. `TaskRow` and `IssueRow` are `.equatable()` (IssueRow gets its values from the Store when it is made and does not observe it); `TodoRules.label` keeps its `DateFormatter`s. A new field a row shows goes into its `==`.
- No jumps in the list: Needs you is one section in one place whether or not something works, the Tasks section under Pinned has an optional head instead of two forms, and the status (old copy, offline, error, "Updating…" after 1 s) is a bar above the tab bar (`statusBar`, a bottom safe area inset), not a row. Animations sit on the overlay they belong to (the heads-up banner, the flash bar, the columns for `beside`), not on the whole app.
- The app's root (`TaskdeskApp`) holds the Store without observing it; `RootView` follows only whether the app is paired, and the link action is made once (`RootLinks`). The tab tick plays only for taps in the tab bar.
- The reply box's text is a `DraftBox` (a class held in `@State`, not observed by the chat); only `DraftObserving` around `composerContent` observes it, so a keystroke redraws the reply box, not the chat. Nothing outside `composerContent` may read `draft` in the body.
- The chat's poll sends its ETag (`API.events(_:etag:)`, `eventsEtag`); the events route (web `routes/tasks.ts` and the phone listener `mobile.ts`) answers through `jsonCached` (gzip, 304 when unchanged), so an unchanged chat is neither downloaded nor decoded. A local change to `events` the server does not have yet (Cancel of a queued reply) clears `eventsEtag`, so the next load brings the whole chat.
