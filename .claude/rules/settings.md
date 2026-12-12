---
paths:
  - "server/settings.ts"
---

`server/settings.ts`: the person's name, whether they saw the tour, keep awake (`~/.taskdesk/settings.json`).

A `settings.json` that parses but is not an object (`null`, a list, plain text) reads as the defaults with one log line, and a `name` that is not text falls back to the guessed name; the other fields still read (`getSettings`, tests `server/settings.test.ts`).
