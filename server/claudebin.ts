// Where Claude Code is on this machine: the one answer every part asks (the runner's sessions, the setup info's
// `claude`, the welcome tour's install list and the account sign-in), so they never disagree: a model step stuck
// with every button off, or a second copy installed next to one the person already has (nvm, volta, bun, mise, npm).
// Order: TASKDESK_CLAUDE, then the usual install places (also right after the tour installed it, before a new shell
// has ~/.local/bin on its PATH), then a lookup on the PATH the sessions get (cleanEnv). A copy older than the SDK
// needs (MIN_CLAUDE) is skipped when a newer one comes later in that order. Tests claudebin.test.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanEnv } from './env.ts';
import { isServer } from './mode.ts';

/** An executable file (not a folder, not a dangling link). */
export function isExecutable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The fixed install places, best first: Claude Code's own installer, its old local install, then the system's. */
export function fixedPlaces(home: string, server: boolean): string[] {
  const own = [path.join(home, '.local/bin/claude'), path.join(home, '.claude/local/claude')];
  return server ? [...own, '/usr/local/bin/claude', '/usr/bin/claude'] : [...own, '/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/usr/bin/claude'];
}

/** The oldest Claude Code the Agent SDK can start a session with (it reads MCP servers over stdin from 2.1.326). */
export const MIN_CLAUDE = '2.1.326';

/** "2.1.282 (Claude Code)" or "claude 2.1.282" to [2, 1, 282], or null when no version is in the text. */
export function parseClaudeVersion(text: string): [number, number, number] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Is this version (as `claude --version` prints it) at least `min`? A version that cannot be read counts as new enough. */
export function claudeNewEnough(text: string | null, min = MIN_CLAUDE): boolean {
  const v = text ? parseClaudeVersion(text) : null;
  const m = parseClaudeVersion(min);
  if (!v || !m) return true;
  for (let i = 0; i < 3; i++) if (v[i] !== m[i]) return v[i] > m[i];
  return true;
}

/** Pure: the first executable `claude`, or null. `exec` decides what counts (injected in tests).
 *  With `version` (what `claude --version` prints), the first copy that is new enough wins; when none is, the first
 *  one is returned anyway, so the caller still finds it and can say it is too old. */
export function resolveClaudeIn(opts: { env: Record<string, string | undefined>; pathVar: string; home: string; server: boolean; exec: (p: string) => boolean; version?: (p: string) => string | null }): string | null {
  const forced = opts.env.TASKDESK_CLAUDE;
  if (forced) return forced; // the person's own choice, as it is
  const found: string[] = [];
  for (const p of fixedPlaces(opts.home, opts.server)) if (opts.exec(p)) found.push(p);
  for (const dir of opts.pathVar.split(':')) {
    if (!dir || !dir.startsWith('/')) continue; // a relative PATH entry depends on the folder a command runs in
    const p = path.join(dir, 'claude');
    if (opts.exec(p) && !found.includes(p)) found.push(p);
  }
  if (!opts.version || found.length < 2) return found[0] ?? null;
  return found.find((p) => claudeNewEnough(opts.version!(p))) ?? found[0];
}

const versions = new Map<string, { mtime: number; text: string | null }>();
/** What `<claude> --version` prints, or null when it cannot be run. Cached by path and change time (a version manager's wrapper or an update changes it). */
export function claudeVersionText(p: string): string | null {
  let mtime = 0;
  try {
    mtime = fs.statSync(p).mtimeMs;
  } catch {
    return null;
  }
  const hit = versions.get(p);
  if (hit && hit.mtime === mtime) return hit.text;
  const r = spawnSync(p, ['--version'], { encoding: 'utf8', timeout: 5000, env: cleanEnv() });
  const text = r.status === 0 ? r.stdout.trim() || null : null;
  versions.set(p, { mtime, text });
  return text;
}

/** Claude Code's path on this machine, or null when it is not installed. A copy older than MIN_CLAUDE is only chosen when no newer one is found. */
export function resolveClaude(): string | null {
  return resolveClaudeIn({ env: process.env, pathVar: cleanEnv().PATH ?? '', home: os.homedir(), server: isServer(), exec: isExecutable, version: claudeVersionText });
}

/** The version of the Claude Code Taskdesk would use, when it is older than MIN_CLAUDE (for a plain "update it" message), else null. */
export function claudeTooOld(): { path: string; version: string; min: string } | null {
  if (process.env.TASKDESK_CLAUDE) return null; // the person's own choice (or a test's stand-in): never run to ask
  const p = resolveClaude();
  if (!p) return null;
  const text = claudeVersionText(p);
  if (!text || claudeNewEnough(text)) return null;
  const v = parseClaudeVersion(text)!;
  return { path: p, version: v.join('.'), min: MIN_CLAUDE };
}

/** Is Claude Code installed here (the resolver found an executable)? */
export function claudeInstalled(): boolean {
  const p = resolveClaude();
  return !!p && isExecutable(p);
}
