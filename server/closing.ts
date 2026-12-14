// "I'm closing my computer" (server mode): every task on the person's paired computer moves to the server before the
// lid closes. A working agent hears it at its next step (`closingNote`): it finishes that step, commits its work in
// progress and pushes it to its branch, and ends its turn. Then, also for idle tasks, Taskdesk saves what is still not
// pushed in every folder the task worked in on the computer (`touchedOf`: its folder, the folders of the files it
// edited, the git worktrees it added; `wipAllScript` runs `wip_one` once per git checkout: a commit made in a
// temporary index, pushed to `taskdesk/wip-<task>-<time>`, tracked files only; the person's checkout, index and branch
// stay as they are; in a checkout another task works in too, only the files this task edited), moves the task to the
// server and lets a task that was working go on there at once (`continueNote`). An agent that does not end within a minute is
// stopped and its task moves anyway, with a note. Until the computer connects again (or 15 min), the placement sends
// no new turns there (`closingNow`). The runner does the work (`closeComputer` in runner.ts); this file has the parts
// that are pure, tested in closing.test.ts.
import path from 'node:path';
import { sq } from './places.ts';

/** How to handle working agents when closing the computer: finish the current step (safe), or stop and move now. */
export type CloseMode = 'step' | 'now';
export const closeModeOf = (v: unknown): CloseMode => (v === 'now' ? 'now' : 'step');

/** Legacy 60 s wait constant (still honored when TASKDESK_CLOSE_WAIT_MS is set explicitly). */
export const CLOSE_WAIT_MS = Number(process.env.TASKDESK_CLOSE_WAIT_MS || 60_000);
/** Upper bound for "After the current step" (default 10 min; TASKDESK_CLOSE_STEP_WAIT_MS or TASKDESK_CLOSE_WAIT_MS overrides). */
export const CLOSE_STEP_WAIT_MS = Number(process.env.TASKDESK_CLOSE_STEP_WAIT_MS || process.env.TASKDESK_CLOSE_WAIT_MS || 10 * 60_000);
/** Typical duration of one agent step (ms), used to estimate the wait on "After the current step". */
export const TYPICAL_STEP_MS = 3 * 60_000;

export type ClosingEstimate = { moving: number; working: number; estimateMin: number; capMin: number };

/**
 * Estimates how many minutes "After the current step" will take (0 when nothing is working, else clamped to
 * [1, capMin]) from the running steps' start times and `typicalMs`. Pure, tested.
 */
export function closingEstimate(
  moving: number,
  workingStartedAt: (number | null | undefined)[],
  now = Date.now(),
  capMs = CLOSE_STEP_WAIT_MS,
  typicalMs = TYPICAL_STEP_MS,
): ClosingEstimate {
  const capMin = Math.max(1, Math.round(capMs / 60_000));
  const working = workingStartedAt.length;
  if (working === 0) return { moving, working: 0, estimateMin: 0, capMin };
  let maxRem = 0;
  for (const at of workingStartedAt) {
    const age = typeof at === 'number' && Number.isFinite(at) && at <= now ? now - at : 0;
    const leftToCap = Math.max(0, capMs - age);
    const rem = age < typicalMs ? Math.min(leftToCap, Math.max(60_000, typicalMs - age)) : Math.min(leftToCap, Math.max(60_000, typicalMs / 2));
    if (rem > maxRem) maxRem = rem;
  }
  const estimateMin = Math.max(1, Math.min(capMin, Math.ceil(maxRem / 60_000)));
  return { moving, working, estimateMin, capMin };
}

const closing = new Map<string, number>();
const keyOf = (person: string | null) => person ?? '';
/** The person said they close their computer: no new turns go there for now. */
export function markClosing(person: string | null, ms = 15 * 60_000) {
  closing.set(keyOf(person), Date.now() + ms);
}
/** The computer connected again: it takes turns again. */
export const clearClosing = (person: string | null) => void closing.delete(keyOf(person));
export function closingNow(person: string | null): boolean {
  const until = closing.get(keyOf(person));
  if (!until) return false;
  if (until > Date.now()) return true;
  closing.delete(keyOf(person));
  return false;
}

/** The branches Taskdesk pushes a task's leftover work to: one per close (`stamp`), so a second close never collides. */
export const wipPrefix = (taskId: string) => `taskdesk/wip-${taskId}`;

/**
 * The shell function `wip_one <dir> <suffix> <shared> <files>` for the computer: in `dir`, push what is not on its
 * remote yet without touching the checkout. Prints one line: `clean`, `nogit`, `pushed <branch> [<n> untracked]
 * [<m> others]` or `failed <reason>`.
 * - Changes to tracked files: a commit on top of HEAD made in a temporary index, pushed to a new wip branch
 *   (`taskdesk/wip-<task>-<time><suffix>`). Untracked files stay out (a .gitignore can miss keys and dumps, and this
 *   commit skips the hooks and the private scan); the line counts them.
 * - `shared` = 1 (another task works in the same checkout): only the tracked files listed in the file `files` (the
 *   ones this task edited), on top of HEAD, so the other task's changes (staged ones too) stay out; the line counts the
 *   changed files left (`others`), and commits ahead go to a wip branch only, never to the branch itself.
 * - Only commits that are not pushed: the branch itself when it already has its own upstream of the same name that
 *   is not the remote's default branch (asked from the remote), else a new wip branch. Never the trunk.
 * A Mac's login shell is zsh: no word splitting, no `$x:…` (a modifier), no variable named `path` or `status`.
 */
function wipFunction(taskId: string, message: string): string {
  const pre = wipPrefix(taskId);
  return [
    `wip_one() (`,
    `cd "$1" 2>/dev/null || { echo nogit; exit 0; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo nogit; exit 0; }`,
    `git remote get-url origin >/dev/null 2>&1 || { echo "failed no origin"; exit 0; }`,
    `export GIT_TERMINAL_PROMPT=0`,
    // A computer without a git identity still gets its commit.
    `git config user.email >/dev/null 2>&1 || export GIT_AUTHOR_NAME=Taskdesk GIT_AUTHOR_EMAIL=taskdesk@localhost GIT_COMMITTER_NAME=Taskdesk GIT_COMMITTER_EMAIL=taskdesk@localhost`,
    `wip="${pre}-$(date -u +%Y%m%d-%H%M%S)$2"`,
    `untracked=$(git ls-files --others --exclude-standard 2>/dev/null | wc -l | tr -d ' ')`,
    `note=""; [ "$untracked" -gt 0 ] 2>/dev/null && note=" $untracked untracked"`,
    `t=$(mktemp) || { echo "failed mktemp"; exit 0; }`,
    `if [ "$3" = 1 ]; then`,
    // Shared: HEAD plus this task's own files that git tracks (a path git does not know would fail the whole add).
    `  rm -f "$t"; GIT_INDEX_FILE="$t" git read-tree HEAD >/dev/null 2>&1`,
    `  mine=$(mktemp) || { rm -f "$t"; echo "failed mktemp"; exit 0; }`,
    `  [ -s "$4" ] && tr '\\n' '\\000' < "$4" | xargs -0 git ls-files -z -- > "$mine" 2>/dev/null`,
    `  ok=1; [ -s "$mine" ] && { GIT_INDEX_FILE="$t" git add -u --pathspec-from-file="$mine" --pathspec-file-nul >/dev/null 2>&1 || ok=0; }`,
    `  rm -f "$mine"`,
    `else`,
    // No index yet (a fresh clone of an empty repository): git makes a new one, never from an empty file. `-p` keeps
    // the index's own time, so git still reads a file changed in the same second as the index ("racily clean").
    `  cp -p "$(git rev-parse --git-path index)" "$t" 2>/dev/null || rm -f "$t"`,
    `  ok=1; GIT_INDEX_FILE="$t" git add -u >/dev/null 2>&1 || ok=0`,
    `fi`,
    `[ "$ok" = 1 ] && tree=$(GIT_INDEX_FILE="$t" git write-tree 2>/dev/null) || { rm -f "$t"; echo "failed git add"; exit 0; }`,
    `rm -f "$t"`,
    `base=$(git rev-parse -q --verify 'HEAD^{tree}' 2>/dev/null) || base=$(git hash-object -t tree /dev/null)`,
    // Changed files left in the folder (shared only): what differs from what goes up.
    `[ "$3" = 1 ] && { left=$(git diff --name-only "$tree" -- 2>/dev/null | wc -l | tr -d ' '); [ "$left" -gt 0 ] 2>/dev/null && note="$note $left others"; }`,
    `if [ "$tree" != "$base" ]; then`,
    `  parent=$(git rev-parse -q --verify HEAD) && c=$(git commit-tree "$tree" -p "$parent" -m ${sq(message)}) || c=$(git commit-tree "$tree" -m ${sq(message)}) || { echo "failed commit"; exit 0; }`,
    // ${c}: in zsh "$c:r…" would be a modifier of $c.
    `  e=$(git push -q origin "\${c}:refs/heads/\${wip}" 2>&1 >/dev/null </dev/null) && echo "pushed $wip$note" || echo "failed $(printf %s "$e" | tr '\\n' ' ' | cut -c1-200)"`,
    `  exit 0`,
    `fi`,
    `git rev-parse -q --verify HEAD >/dev/null || { echo "clean$note"; exit 0; }`,
    `b=$(git symbolic-ref -q --short HEAD)`,
    `up=$(git rev-parse --abbrev-ref '@{u}' 2>/dev/null)`,
    `if [ -n "$up" ]; then ahead=$(git rev-list --count '@{u}..HEAD' 2>/dev/null || echo 1); else ahead=$(git rev-list --count HEAD --not --remotes 2>/dev/null || echo 1); fi`,
    `[ "$ahead" = 0 ] && { echo "clean$note"; exit 0; }`,
    // zsh (a Mac's login shell) does not split words, so no `$cmd args`; macOS has no `timeout` by default.
    `if command -v timeout >/dev/null 2>&1; then ls=$(timeout 20 git ls-remote --symref origin HEAD 2>/dev/null); else ls=$(git ls-remote --symref origin HEAD 2>/dev/null); fi`,
    `def=$(printf '%s\\n' "$ls" | sed -n 's#^ref: refs/heads/\\([^[:space:]]*\\)[[:space:]]*HEAD$#\\1#p')`,
    `to="$wip"; [ "$3" != 1 ] && [ -n "$b" ] && [ -n "$def" ] && [ "$up" = "origin/$b" ] && [ "$b" != "$def" ] && to="$b"`,
    `e=$(git push -q origin "HEAD:refs/heads/$to" 2>&1 >/dev/null </dev/null) && echo "pushed $to$note" || echo "failed $(printf %s "$e" | tr '\\n' ' ' | cut -c1-200)"`,
    `)`,
  ].join('\n');
}

/** The script for one folder (`wip_one`, not shared): one result line. */
export function wipScript(dir: string, taskId: string, message: string): string {
  return `${wipFunction(taskId, message)}\nwip_one ${sq(dir)} '' 0 /dev/null`;
}

/** Where a task worked on the computer: folders, each with the files the task edited in it (absolute paths). */
export type Touched = { dirs: Map<string, string[]> };

/** The folders a shell command adds git worktrees at (`git [-C d] worktree add [options] <path>`), after the `cd`s
 *  before it in the same command. Plain words only: a path made by a variable or a subshell is not followed. */
export function worktreeAdds(command: string, cwd: string): string[] {
  const out: string[] = [];
  let here = cwd;
  const words = (part: string) => [...part.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const at = (p: string) => path.posix.resolve(here, p.replace(/^~(?=\/|$)/, homeOf(cwd)));
  for (const part of command.split(/&&|\|\||;|\n|\|/)) {
    const w = words(part.trim());
    if (w[0] === 'cd' && w[1] && !/[$`]/.test(w[1])) {
      here = at(w[1]);
      continue;
    }
    if (w[0] !== 'git') continue;
    let i = 1;
    let base = here;
    while (i < w.length && w[i].startsWith('-')) {
      if (w[i] === '-C' && w[i + 1]) {
        base = at(w[i + 1]);
        i += 2;
      } else if (w[i] === '-c') i += 2;
      else i++;
    }
    if (w[i] !== 'worktree' || w[i + 1] !== 'add') continue;
    for (i += 2; i < w.length; i++) {
      if (['-b', '-B', '--reason'].includes(w[i])) i++;
      else if (!w[i].startsWith('-')) {
        if (!/[$`]/.test(w[i])) out.push(path.posix.resolve(base, w[i].replace(/^~(?=\/|$)/, homeOf(cwd))));
        break;
      }
    }
  }
  return out;
}
/** `~` in a command: the home the folder is in (/Users/<name> or /home/<name>), else the folder itself. */
const homeOf = (cwd: string) => /^\/(?:Users|home)\/[^/]+/.exec(cwd)?.[0] ?? cwd;

type ToolEvent = { kind: string; name?: string; file?: string; input?: unknown; act?: string; text?: unknown };
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MAX_DIRS = 40;
const MAX_FILES = 400;

/**
 * Where a task worked on the computer, from its chat: its folder, the folders of the files it edited and the git
 * worktrees it added (`cwd` is the folder on the computer). Only since its last move (`Moved to …`): before it the
 * task worked on another machine, whose paths mean nothing here.
 */
export function touchedOf(cwd: string, events: ToolEvent[]): Touched {
  let from = 0;
  events.forEach((e, i) => {
    if (e.kind === 'activity' && e.act === 'place' && typeof e.text === 'string' && /^Moved to /.test(e.text)) from = i + 1;
  });
  const dirs = new Map<string, string[]>([[cwd, []]]);
  let files = 0;
  const add = (dir: string, file?: string) => {
    if (!dirs.has(dir)) {
      if (dirs.size >= MAX_DIRS) return;
      dirs.set(dir, []);
    }
    const list = dirs.get(dir)!;
    if (file && files < MAX_FILES && !list.includes(file)) {
      list.push(file);
      files++;
    }
  };
  for (const e of events.slice(from)) {
    if (e.kind !== 'tool') continue;
    if (e.file && EDITS.has(e.name ?? '')) {
      const abs = path.posix.resolve(cwd, e.file);
      add(path.posix.dirname(abs), abs);
    } else if (e.name === 'Bash' && typeof e.input === 'string') {
      let command = '';
      try {
        const v = JSON.parse(e.input) as { command?: unknown };
        if (typeof v.command === 'string') command = v.command;
      } catch {
        // not JSON: no command
      }
      if (command.includes('worktree')) for (const d of worktreeAdds(command, cwd)) add(d);
    }
  }
  return { dirs };
}

/**
 * The script for all of a task's folders: each folder's git checkout once (two folders in one checkout are one; a
 * folder that is gone or not in git is skipped), `wip_one` in each, a checkout another task works in too (`others`:
 * those tasks' folders) as shared. Prints `<checkout>\t<result line>` per checkout, or `nogit` when there is none.
 * The second checkout's branch gets the suffix `-2` (two worktrees of one repository in the same second).
 */
export function wipAllScript(own: Touched, others: string[], taskId: string, message: string): string {
  const lines = [
    wipFunction(taskId, message),
    `td_root() { ( cd "$1" 2>/dev/null && git rev-parse --show-toplevel 2>/dev/null ); }`,
    `L=$(mktemp -d 2>/dev/null) || { echo "failed mktemp"; exit 0; }`,
    `: > "$L/roots"; : > "$L/others"`,
    `td_other() { r=$(td_root "$1") && printf '%s\\n' "$r" >> "$L/others"; return 0; }`,
    `td_own() {`,
    `  r=$(td_root "$1") || return 0`,
    `  i=$(grep -n -x -F -- "$r" "$L/roots" | head -n 1 | cut -d: -f1)`,
    `  if [ -z "$i" ]; then printf '%s\\n' "$r" >> "$L/roots"; i=$(wc -l < "$L/roots" | tr -d ' '); : > "$L/f$i"; fi`,
    `  shift; for f in "$@"; do printf '%s\\n' "$f" >> "$L/f$i"; done`,
    `}`,
    ...[...new Set(others)].map((d) => `td_other ${sq(d)}`),
    ...[...own.dirs].map(([d, files]) => `td_own ${[d, ...files].map(sq).join(' ')}`),
    `i=0`,
    `while IFS= read -r r; do`,
    `  i=$((i + 1))`,
    `  s=0; grep -q -x -F -- "$r" "$L/others" && s=1`,
    `  sfx=""; [ "$i" -gt 1 ] && sfx="-$i"`,
    `  printf '%s\\t%s\\n' "$r" "$(wip_one "$r" "$sfx" "$s" "$L/f$i" </dev/null | tail -n 1)"`,
    `done < "$L/roots"`,
    `rm -rf "$L"`,
    `[ "$i" = 0 ] && echo nogit`,
    `exit 0`,
  ];
  return lines.join('\n');
}

export type WipResult = { kind: 'clean' | 'nogit' | 'pushed' | 'failed'; branch?: string; reason?: string; untracked?: number; others?: number };
export type WipAt = { dir: string; result: WipResult };

export function parseWip(out: string, code: number | null): WipResult {
  const line = out.trim().split('\n').pop() ?? '';
  if (code === null) return { kind: 'failed', reason: 'the computer did not answer' };
  const u = /\s(\d+) untracked(?:\s|$)/.exec(line);
  const o = /\s(\d+) others$/.exec(line);
  const counts = { ...(u ? { untracked: Number(u[1]) } : {}), ...(o ? { others: Number(o[1]) } : {}) };
  if (/^clean\b/.test(line)) return { kind: 'clean', ...counts };
  if (line === 'nogit') return { kind: 'nogit' };
  const m = /^pushed (\S+)/.exec(line);
  if (m) return { kind: 'pushed', branch: m[1], ...counts };
  return { kind: 'failed', reason: line.replace(/^failed\s*/, '').trim() || `exit ${code}` };
}

/** The lines of `wipAllScript`: one result per checkout (none: nothing in git). Anything else is one failure. */
export function parseWips(out: string, code: number | null, dir: string): WipAt[] {
  if (code === null) return [{ dir, result: parseWip('', null) }];
  const lines = out.split('\n').filter((l) => l.trim());
  const rows = lines.filter((l) => l.includes('\t')).map((l) => {
    const tab = l.indexOf('\t');
    return { dir: l.slice(0, tab), result: parseWip(l.slice(tab + 1), code) };
  });
  if (rows.length) return rows;
  const last = lines[lines.length - 1]?.trim();
  if (last === 'nogit') return [];
  return [{ dir, result: parseWip(out, code) }];
}

/** One line for the chat and the agent: what Taskdesk did with the work left in the folder on the computer. */
export function wipLine(r: WipResult, dir: string): string {
  const left = r.untracked ? ` ${r.untracked === 1 ? '1 new file that git does not track yet stays' : `${r.untracked} new files that git does not track yet stay`} there (never pushed by Taskdesk).` : '';
  const shared = r.others
    ? ` Another task works in this folder too, so Taskdesk took only the files this task edited: ${r.others === 1 ? '1 other changed file stays' : `${r.others} other changed files stay`} there, also changes this task made with commands.`
    : '';
  if (r.kind === 'pushed') return `Taskdesk pushed the work that was not pushed in ${dir} on the computer to the branch \`${r.branch}\`.${shared}${left}`;
  if (r.kind === 'failed') return `Taskdesk could not push the work left in ${dir} on the computer (${r.reason}): it stays there until the computer is back.`;
  return shared || left ? `In ${dir} on the computer:${shared}${left}` : '';
}

/** The lines of all a task's folders, in one text. */
export const wipLines = (rs: WipAt[]) =>
  rs
    .map((r) => wipLine(r.result, r.dir))
    .filter(Boolean)
    .join(' ');

/** For the agent on the computer: finish the step, commit and push, end the turn. */
export const closingNote = (n: string, server: string) =>
  `[Taskdesk: ${n} is closing the computer now.] Finish the step you are in and start no new one. Commit all your work in progress, also unfinished work (a WIP commit), and push it to its branch (never to the default branch: make a branch first when you are on it). Do this in every folder and worktree you changed; in a folder another task shares, commit only the files you changed. Then end your turn with one line that names the branch. The task then goes on at once on ${server}, from that branch; work that is not pushed stays behind on the computer.`;

/** For the agent on the server, after the move. */
export const continueNote = (n: string, server: string, wip: string, stopped: boolean, mode: CloseMode = 'step', waitMin = Math.max(1, Math.round(CLOSE_STEP_WAIT_MS / 60_000))) =>
  `${n} closed the computer, so this task moved to ${server} and goes on here.${stopped ? (mode === 'now' ? ' Your last step on the computer was stopped right away so the task could move immediately: check what it left.' : ` Your last step on the computer did not end within ${waitMin === 1 ? 'a minute' : `${waitMin} minutes`}, so Taskdesk stopped it: check what it left.`) : ''}${wip ? ` ${wip}` : ''} Get your work from its branch (fetch it here, in a worktree when the folder is shared), check where you stopped and continue.`;
