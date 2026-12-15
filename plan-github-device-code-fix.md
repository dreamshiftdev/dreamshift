# Fix plan: the GitHub device code is invisible (the sign-in sheet opens behind Settings)

Status: plan only, not implemented. Untracked file — delete or move it before merging anything.

## Problem

Clicking **Sign in to GitHub** on `Settings › Connectors › GitHub` (`web/GithubSettings.tsx`) opens
`https://github.com/login/device` in the browser but shows no 8-digit code in the app.

- `githubSignIn` (`web/App.tsx:5884`) starts the sign-in terminal but leaves the full-screen Settings page open.
- `.settings` is `position: fixed; z-index: 45` (`web/styles.css:1612`), the terminal sheet is `z-index: 30`
  inside `<main>` (`web/styles.css:323`) → the sheet that prints `Your one-time code: XXXX-XXXX` is painted over.
- `api.githubLogin` (`web/api.ts:990`) opens the device page in the same click, so the person lands on GitHub's
  "Authorize your device" page with no code anywhere, while the app still says "Sign in to GitHub".

The code itself parses fine: `signInFrom` (`web/termlinks.ts`) returns
`{url: "https://github.com/login/device", code: "ABCD-1234"}` for the kit's output, and the sheet renders it as
"Open sign-in page … then enter `XXXX-XXXX`" (`web/Terminal.tsx:126-151`). Only visibility is broken.

Settings also **traps Tab inside itself** and is `aria-modal` when full-screen
(`web/Settings.tsx:194-212`, `:382`), so simply raising the sheet's `z-index` would show it but leave its
buttons unreachable by keyboard.

Also broken (same cause, same fix): `onStartTerm` (`web/App.tsx:6443` → `web/Logins.tsx:390`, the Microsoft
device sign-in of a phone-held account on ⇧M) and `onOpen("github")` (`web/App.tsx:6494`, Settings › Import
from your computer).

Not broken: the welcome tour (`web/TourGithub.tsx` → `TourSignIn`, the terminal is embedded in the tour card)
and the phone apps (they read the code via `GET /api/github/login/<id>` / `githubDeviceOf`).

## Approach

Close the full-screen Settings page when a terminal starts from it, remember which page it was, and bring that
page back when the terminal ends — the pattern already used for the account dialog (`reopenAccounts`,
`web/App.tsx:965`, `:5852-5859`, `:7556-7560`) and `modelsSignIn` (`web/App.tsx:5962`, *"the terminal takes
the window, and when it ends the page comes back"*).

Alternatives considered and rejected:

- **CSS only** (`z-index: 30` → `var(--z-popover)` = 46): one line, but Settings keeps `aria-modal` and its
  Tab trap, so the sheet would be visible yet keyboard-inaccessible; it also changes stacking against
  `.preview.full` (40) and needs a `design/lint-baseline.json` update (ratchet: counts may only fall with
  `--update`).
- **Show the code inline on the GitHub page** (poll `GET /api/github/login/<id>`, like the phone apps): best
  UX, but a second code surface next to the terminal, more state, and the terminal would still run hidden.

## Steps

### 1. Pure decision helper + test — new `web/termsettings.ts`, `web/termsettings.test.ts`

```ts
/** The page to remember before a terminal starts from Settings, or null (nothing open, or beside the chat:
 *  there the sheet shows in the chat column and the page stays). */
export function closePageForTerm(section: SettingsId | null, beside: boolean): SettingsId | null

/** What to open again when the terminal ends: the remembered page, unless the person opened Settings
 *  meanwhile (never stomped). One-shot. */
export function reopenPageForTerm(saved: SettingsId | null, onSettings: boolean): SettingsId | null
```

Tests: full-screen page → remembered; `beside` → null; no page → null; reopen only when the route is not on
Settings; one-shot. Runs automatically (`pnpm test` picks up `web/*.test.ts`).

### 2. `web/App.tsx` — remember and restore

- Next to `reopenAccounts` (`:965`): `const reopenSettings = useRef<SettingsId | null>(null);`
- Right after `startTerm` (`:3140`):

```ts
/** A terminal started from a full-screen Settings page: the page would cover its sheet (and keep Tab inside
 *  itself), so it closes at once and comes back when the terminal ends (like `reopenAccounts`). */
const startTermFromSettings = (label: string, call: () => Promise<{ terminalId: string }>) => {
  reopenSettings.current = closePageForTerm(settings, besideSettings);
  if (reopenSettings.current) setSettings(null);
  void startTerm(label, call, true);
};

/** The page a terminal was started from comes back when it ends (or never started). */
const endTermFromSettings = () => {
  const back = reopenSettings.current;
  reopenSettings.current = null;
  if (back && routeRef.current.page !== "settings") setSettings(back);
};
```

`settings` is route-derived (`web/App.tsx:591`); `setSettings(null)` closes via `closePage` → `back()`;
`routeRef` gives the fresh route from any closure (important: `startTerm` is a `useCallback` with stale deps).

### 3. Wire the restore

- `startTerm`'s `catch` (`:3134-3137`): call `endTermFromSettings()` before `flash(...)` — a failed
  `POST /api/github/login` must not dump the person out of Settings with only a toast. Add it to the
  callback's deps (`[flash, endTermFromSettings]`).
- `TerminalPane`'s `onClose` (`:7551-7563`), next to the `reopenAccounts` block: `endTermFromSettings();` —
  fires on the manual Close and on the 1.6 s auto-close after exit 0.

### 4. Switch the three broken call sites to `startTermFromSettings`

| Site | Flow |
| --- | --- |
| `githubSignIn` (`web/App.tsx:5884`) | GitHub page, Connectors row, Connectors-per-folder row |
| `onStartTerm` (`web/App.tsx:6443` → `web/Logins.tsx:390`) | Microsoft device sign-in of a phone-held account (⇧M) |
| `onOpen("github")` (`web/App.tsx:6494`) | Settings › Import from your computer |

Leave alone:

- `modelsSignIn` (`:5963`) and the account dialog (`:5856`) — they close Settings themselves and reopen
  *their* dialog.
- `runCommand` (`:3115`) and the setup rail (`:7653`) — not started from Settings.
- `onTerminal` in `folderConnectors` (`:5891`) already closes Settings via `setConnectors(false)`; add a short
  comment there so the reason is written down.

### 5. Rule notes (same PR, per CLAUDE.md)

- `.claude/rules/connectors-logins.md` — GitHub sign-in sentence: a sign-in started from Settings closes the
  page and the same page returns when the terminal ends.
- `.claude/rules/setup-checklist.md` — its GitHub bullet, same clause.
- `.claude/rules/web-misc.md` — `Terminal.tsx` bullet: one clause on `startTermFromSettings` /
  `reopenSettings`.

No `web/settings.cases.json`, iOS, Android or i18n changes: no Settings row and no new user-visible text
(comments only).

### 6. Checks

```bash
pnpm typecheck
pnpm test
pnpm design:check     # unchanged: no CSS in this option
```

## Edge cases

| Case | Behaviour |
| --- | --- |
| Full-screen Settings | page closes, remembered, returns when the terminal ends |
| Beside the chat (⇧⌘,) | page stays; the sheet is visible in the chat column |
| No Settings open (setup rail, ⌘K) | nothing to close, nothing to reopen |
| `POST /api/github/login` fails | `startTerm` catch → page returns, error flashed |
| Non-zero exit (device flow refused, `gh` missing) | sheet stays with `Failed (exit N)`; page returns when it closes |
| Success | auto-close after 1600 ms → page returns, row shows "Signed in as …" (the page's own poll, `load()` on mount) |
| Person opens Settings while the terminal runs | route check: their page wins, never stomped |
| Sheet replaced by another terminal before it closes | ref leaks once and reopens the page they came from — benign, one-shot, never over an open Settings |

## Manual verification (second instance, per CLAUDE.md)

```bash
env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts
```

1. `#/settings/connector-github` → **Sign in to GitHub**: page closes at once, sheet shows
   *"Open sign-in page … then enter `XXXX-XXXX`"*, `github.com/login/device` opens; Tab reaches the sheet's
   buttons (no Settings trap left).
2. Enter the code → `Signed in as …` → sheet closes by itself → same page returns showing **Signed in as …**.
3. Failure (offline, or an invalid own-app client id): sheet shows `Failed (exit N)`, closing it returns the
   page, error flashed.
4. Beside mode (⇧⌘,): page stays open, sheet visible in the chat column.
5. ⇧M → GitHub row sign-in, and Import from your computer → github: same behaviour. Microsoft device sign-in
   (⇧M, phone-held row) on a server: same.
6. Regression: account dialog and Models sign-ins still reopen *their* dialogs; the welcome tour
   (`TourSignIn`) untouched.

## PR notes

Branch name, commit message, PR text and code are public — no private data, no AI attribution. Rule notes
updated in the same PR. Merge through the queue: `gh pr edit <n> --add-label queue`, then
`node scripts/merge-queue/merge-queue.mjs wait <n>` (never merge by hand).
