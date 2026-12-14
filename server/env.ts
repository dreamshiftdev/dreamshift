// Environment for agent sessions and terminals: the user's PATH, without variables of a parent Claude session
// and without the service's secrets (server mode: TASKDESK_SECRET_*, TASKDESK_ACCOUNT_*, CLAUDE_CODE_OAUTH_TOKEN).
// Nor the service's own unix sockets (TASKDESK_SOCKET, TASKDESK_ADMIN_SOCKET): a test instance an agent starts must
// never bind them (it once took the live sockets over, and `tailscale serve` answered 502 until a restart).
import fs from 'node:fs';
import os from 'node:os';
import { isServer } from './mode.ts';

const DROP = /^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AUTOCOMPACT|CLAUDE_PREVIEW|ANTHROPIC_BASE_URL|MCP_|USE_LOCAL_OAUTH|USE_STAGING_OAUTH|AI_AGENT|DISABLE_MICROCOMPACT|DISABLE_AUTOUPDATER|API_TIMEOUT_MS|BAGGAGE|TASKDESK_SECRET_|TASKDESK_ACCOUNT_|TASKDESK_(?:ADMIN_)?SOCKET$)/i;

/** Taskdesk's own tools on this computer (the GitHub CLI the welcome tour installs, installer.ts; the Mac's Touch ID
 *  helpers): on the PATH of every session, terminal and command through cleanEnv. `TASKDESK_TOOLS` for a test instance. */
export const TOOLS_DIR = () => process.env.TASKDESK_TOOLS || `${os.homedir()}/.taskdesk/bin`;

/**
 * The agent environment of this server or computer: one file of `K=V` lines that every agent session gets, whatever its
 * engine (Claude Code, Codex, Antigravity, the ACP agents) and every terminal, e.g. `VITEST_MAX_WORKERS=3` so the git
 * hooks' test runs in many tasks at once do not take every core. On a server `/etc/taskdesk-agent-env` (root's, 0644;
 * install-server.sh writes its defaults once), elsewhere `<data>/agent-env`; `TASKDESK_AGENT_ENV_FILE` for a test
 * instance. On a shared server the run-as wrapper reads it as root and puts it into each unit (deploy/taskdesk-as
 * read_agent_env, with the same rule; units also run at a lower CPU priority than the service there); here cleanEnv
 * adds it for the sessions this service starts itself. Not for keys.
 */
export const AGENT_ENV_SKIP = /^(HOME|USER|LOGNAME|SHELL|PATH|TMPDIR|LANG|TERM|XDG_RUNTIME_DIR|DOCKER_HOST|CODEX_HOME|BASH_ENV|ENV|LD_.*|TASKDESK_.*|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|GH_TOKEN|CODEX_API_KEY)$/;
export const agentEnvFile = () =>
  process.env.TASKDESK_AGENT_ENV_FILE || (isServer() ? '/etc/taskdesk-agent-env' : `${process.env.TASKDESK_DATA || `${os.homedir()}/.taskdesk`}/agent-env`);
export function parseAgentEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let n = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^\s*(#|$)/.test(line)) continue;
    const i = line.indexOf('=');
    const k = i < 0 ? line : line.slice(0, i);
    let v = line.slice(i + 1);
    if (i < 0 || !/^[A-Z_][A-Z0-9_]{0,63}$/.test(k) || AGENT_ENV_SKIP.test(k) || v.length > 1024) continue;
    const q = /^"(.*)"$/.exec(v) ?? /^'(.*)'$/.exec(v);
    if (q) v = q[1];
    out[k] = v;
    if (++n >= 64) break;
  }
  return out;
}
let agentEnvCache: { file: string; mtime: number; env: Record<string, string> } | null = null;
export function agentEnv(file = agentEnvFile()): Record<string, string> {
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (agentEnvCache?.file !== file || agentEnvCache.mtime !== mtime) agentEnvCache = { file, mtime, env: parseAgentEnv(fs.readFileSync(file, 'utf8')) };
    return agentEnvCache.env;
  } catch {
    return {};
  }
}

export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !DROP.test(k)) env[k] = v;
  Object.assign(env, agentEnv());
  const home = os.homedir();
  env.PATH = isServer()
    ? [`${home}/.local/bin`, '/usr/local/bin', '/usr/bin', '/bin', env.PATH ?? ''].filter(Boolean).join(':')
    : // Taskdesk's own tools (the pinned gh) last: only a fallback when the person has none of their own.
      [`${home}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin', env.PATH ?? '/usr/bin:/bin', TOOLS_DIR()].join(':');
  return { ...env, ...extra };
}

/**
 * When Claude Code compacts a session: at about this many tokens of context (the window minus a small buffer). 400k is
 * Claude Code's own default from 2.1.334 on (Anthropic's choice of quality against cost); versions before it use the
 * whole 1M window of the 1M models, so long tasks ran with up to 970k tokens of context,
 * and every turn read all of it again (in Nov 2026, 43 % of the cost came from calls above 400k). The env variable
 * (not the setting) also holds for a resumed session that is already larger. `TASKDESK_COMPACT_WINDOW`: another
 * size; `0` or `off`: Claude Code's own default.
 */
export const COMPACT_WINDOW = 400_000;
export function compactWindow(v = process.env.TASKDESK_COMPACT_WINDOW): number | null {
  const t = v?.trim().toLowerCase();
  if (!t) return COMPACT_WINDOW;
  if (t === '0' || t === 'off') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 50_000 ? Math.round(n) : COMPACT_WINDOW;
}
export const compactEnv = (v?: string): Record<string, string> => {
  const w = compactWindow(v);
  return w ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(w) } : {};
};
/** The WhatsApp chat's window (whatsapp.ts): smaller, since its whole chat is in its log (chatlog.ts) and a new chat
 *  day starts a new session; a long booking or browser session still fits without a compaction in the middle. */
export const CHAT_WINDOW = 300_000;
/** The large window a person can turn on for one task (Task.contextWindow, ⇧K): the model's full 1M context. */
export const FULL_WINDOW = 1_000_000;
/** A task's compaction: its own window when the person set one, else the default (compactEnv). */
export const taskCompactEnv = (own?: number | null, v?: string): Record<string, string> =>
  own && own >= 50_000 ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(Math.round(own)) } : compactEnv(v);
