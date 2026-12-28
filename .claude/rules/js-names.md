---
paths:
  - "scripts/js-names.mjs"
  - "scripts/js-names.test.mjs"
  - "electron/tsconfig.json"
  - "kit/tsconfig.json"
  - "kit/**/*.d.mts"
  - "kit/**/*.d.cts"
---

# Undefined names in plain JavaScript

`electron/` (CommonJS) and `kit/` (ESM and CommonJS) are plain JavaScript that the main `tsc -p .` does not compile, so a function renamed in one place and still called by its old name broke only at run time (the desktop app's one-click sign-in for Claude, ChatGPT and Gemini, nine days).

`pnpm typecheck` (CI's typecheck job) also runs `scripts/js-names.mjs` (tested, `scripts/js-names.test.mjs`): tsc's checker with `checkJs` over `electron/tsconfig.json` and `kit/tsconfig.json` (every `.mjs`, `.cjs` and `.js` there, tests too). It fails only on names that do not exist: a name that is not defined, an imported member a module does not export (also `const { x } = require(...)`), use before declaration, a double declaration, reported only for files inside the checked folder. The type guesses tsc makes in untyped JS (a default parameter `() => {}` taken as a function without arguments, an options object typed by its defaults) are left out: they are not run-time bugs.

The JS is checked as Node runs it. The hand-written `kit/lib/*.d.mts`/`*.d.cts` describe only what the service imports from the kit, and tsc resolves `./util.mjs` to `util.d.mts` when it exists, so every kit import of a member the declaration leaves out looked missing. A folder with declaration files is therefore checked in a temporary copy without them, with every other top-level entry (`server/`, `node_modules/`) linked in. Whether a declaration still matches its module is not part of this check.

To add a folder: give it a `tsconfig.json` like `kit/tsconfig.json` and add it to the default list at the end of `scripts/js-names.mjs`. Don't add source-reading tests that only check a name is defined; read a source file in a test only for wiring the check cannot see.
