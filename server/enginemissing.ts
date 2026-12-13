// An engine that is not installed where its session starts. Claude Code (claudebin.ts finds it): a session this
// service starts itself is checked before it starts (`claudePreflight`). The Codex CLI (bundled with
// @openai/codex-sdk, `codexBin` in providers.ts): the SDK's own words become the person's text (`engineMissing`).
// A Claude Code too old for the SDK ("too old to read MCP servers over stdin") becomes CLAUDE_TOO_OLD the same way.
// "is not installed" / "is too old" keep these out of bug report offers (`notABug`); none is retried. Tests enginemissing*.test.ts.

export const CLAUDE_NOT_INSTALLED =
  'Claude Code is not installed here, so the agent cannot start. Install it (on a computer the welcome tour does it, or: curl -fsSL https://claude.ai/install.sh | bash), then press Resume.';
/** The oldest Claude Code the Agent SDK reads MCP servers from over stdin with. */
export const MIN_CLAUDE = '2.1.326';
export const CLAUDE_TOO_OLD =
  `Claude Code is too old, Taskdesk needs ${MIN_CLAUDE} or newer. Update it (claude update, or: curl -fsSL https://claude.ai/install.sh | bash), then press Resume.`;
export const CODEX_NOT_INSTALLED =
  'The Codex CLI is not installed here (it comes with Taskdesk), so the agent cannot start. Pick another model for this task (Model…, ⌘⇧M) or install Taskdesk again, then press Resume.';

/** The Codex SDK's words when its CLI binary for this machine is not there (`findCodexPath`). */
const SDK_NO_CODEX = /^Unable to locate Codex CLI binaries\b/;
/** The Agent SDK's words when the Claude Code it starts is older than it needs. */
const SDK_CLAUDE_OLD = /^This Claude Code is too old to read MCP servers over stdin\b/;

/** The person's text for an SDK error that means the engine is not installed, else null (the error stays as it is). */
export function engineMissing(error: string): string | null {
  const e = error.trim();
  if (SDK_NO_CODEX.test(e)) return CODEX_NOT_INSTALLED;
  if (SDK_CLAUDE_OLD.test(e)) return CLAUDE_TOO_OLD;
  return null;
}

/**
 * Before a Claude Code session starts: it needs Claude Code on this machine when this service starts the process
 * itself. Another place (an SSH machine, the person's Mac) or the run-as wrapper starts it there, with its own install.
 * `TASKDESK_CLAUDE` set to a bare name (`claude`) is looked up on the PATH by the spawn itself: not checked here.
 */
export function claudePreflight(o: { startsHere: boolean; installed: boolean; forced?: string }): string | null {
  if (!o.startsHere || o.installed) return null;
  if (o.forced && !o.forced.includes('/')) return null;
  return CLAUDE_NOT_INSTALLED;
}
