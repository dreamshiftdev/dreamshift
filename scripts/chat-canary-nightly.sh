#!/usr/bin/env bash
# The nightly chat canary (docs/chat-canary.md, "Every night"): a fresh worktree of the ref (default origin/master),
# its dependencies from the lockfile, the sign-ins from the key store, then scripts/chat-canary.mjs. The report stays in
# ~/.taskdesk/chat-canary/<run>, `latest` points at the newest. Exit code: the canary's (0 green or only skips, 1 red,
# 2 could not run).
#
#   scripts/chat-canary-nightly.sh [ref] [-- more canary flags]
#
# Machine-specific settings live outside the repository, in ~/.config/taskdesk/chat-canary.env (or
# $CHAT_CANARY_ENV): CANARY_CODEX_HOMES, CANARY_AGY_HOMES, CANARY_ENGINES, and where the secrets come from: the key
# store names CANARY_SECRET_CLAUDE (whitespace-separated Claude tokens) and CANARY_SECRET_OPENROUTER, or
# CANARY_CLAUDE_TOKENS_CMD, a command that prints the tokens (e.g. reads the service's own token files, so a token the
# service renews is the canary's too). Values never go on a command line.
set -euo pipefail

ROOT="${CHAT_CANARY_REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
REF="${1:-origin/master}"
[ "$#" -gt 0 ] && shift
[ "${1:-}" = "--" ] && shift

REAL_HOME="${TASKDESK_REAL_HOME:-$HOME}"
CONF="${CHAT_CANARY_ENV:-$REAL_HOME/.config/taskdesk/chat-canary.env}"
if [ -f "$CONF" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$CONF"
  set +a
fi

secret() { [ -n "${1:-}" ] && taskdesk secret get "$1" 2>/dev/null || true; }
if [ -n "${CANARY_CLAUDE_TOKENS_CMD:-}" ]; then
  CANARY_CLAUDE_TOKENS="$(bash -c "$CANARY_CLAUDE_TOKENS_CMD")"
else
  CANARY_CLAUDE_TOKENS="$(secret "${CANARY_SECRET_CLAUDE:-}")"
fi
CANARY_OPENROUTER_KEY="$(secret "${CANARY_SECRET_OPENROUTER:-}")"
export CANARY_CLAUDE_TOKENS CANARY_OPENROUTER_KEY

REPORTS="${CHAT_CANARY_REPORTS:-$REAL_HOME/.taskdesk/chat-canary}"
RUN="$(date -u +%Y%m%d-%H%M)"
OUT="$REPORTS/$RUN"
mkdir -p "$OUT"

WT="$(mktemp -d "${TMPDIR:-/tmp}/td-canary-wt.XXXXXX")"
cleanup() { git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || rm -rf "$WT"; }
trap cleanup EXIT

git -C "$ROOT" fetch --quiet origin
git -C "$ROOT" worktree add --quiet --detach "$WT" "$REF"
echo "chat canary: $(git -C "$WT" log -1 --format='%h %s') → $OUT"
(cd "$WT" && pnpm install --frozen-lockfile --ignore-scripts --reporter=silent) >"$OUT/install.log" 2>&1 || {
  echo "chat canary: pnpm install failed, see $OUT/install.log" >&2
  exit 2
}

status=0
node "$WT/scripts/chat-canary.mjs" --out "$OUT" "$@" || status=$?
ln -sfn "$OUT" "$REPORTS/latest"
# Old reports: the newest 30 stay.
find "$REPORTS" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n -30 | xargs -r rm -rf
exit "$status"
