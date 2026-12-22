#!/usr/bin/env bash
# Claude Code for every person of a shared server: the native binary that Dreamshift's own lockfile pins
# (@anthropic-ai/claude-agent-sdk-<platform>-<arch>, a dependency of the Agent SDK; pnpm's minimumReleaseAge applies,
# CLAUDE.md "Supply chain"), copied root-owned into the server's claude library with the server's claude binary as a
# link to it, like scripts/install-codex.sh. Every person runs that one version as themselves through the run-as
# wrapper (deploy/taskdesk-as, mode claude: a person's own ~/.local/bin/claude still wins, so people added before keep
# theirs), and Claude Code's own updater cannot replace it. Each person's sign-in stays their own ~/.claude.
# A new person needs no install of their own (scripts/add-person.sh installs no engine).
# Run as root after `pnpm install` in the app folder; install-server.sh calls it. Safe to run again (a no-op when the
# same binary is there).
#   scripts/install-claude.sh [APP]   (default: the folder this script is in, one up)
set -euo pipefail
APP=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
os=$(uname -s)
arch=$(uname -m)
case "$os:$arch" in
  Linux:x86_64|Linux:amd64) PACKAGE=linux-x64 ;;
  Linux:aarch64|Linux:arm64) PACKAGE=linux-arm64 ;;
  Darwin:x86_64|Darwin:amd64) PACKAGE=darwin-x64 ;;
  Darwin:arm64|Darwin:aarch64) PACKAGE=darwin-arm64 ;;
  *) echo "No Claude Code for $os $arch" >&2; exit 1 ;;
esac
# Follow the Agent SDK's platform optionalDependency first (glibc on Linux, not -musl), then fall back to .pnpm.
src=$(node -e '
  const {realpathSync} = require("node:fs");
  const {createRequire} = require("node:module");
  const path = require("node:path");
  const [app, pkg] = process.argv.slice(1);
  try {
    const sdkManifest = realpathSync(path.resolve(app, "node_modules/@anthropic-ai/claude-agent-sdk/package.json"));
    const fromSdk = createRequire(sdkManifest);
    const platformJson = fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-${pkg}/package.json`);
    console.log(path.join(path.dirname(platformJson), "claude"));
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND" && error.code !== "ENOENT") throw error;
  }
' "$APP" "$PACKAGE")
if [ -z "$src" ] || [ ! -x "$src" ]; then
  src=$(find "$APP/node_modules/.pnpm" -maxdepth 5 -type f -path "*/@anthropic-ai+claude-agent-sdk-$PACKAGE@*/node_modules/@anthropic-ai/claude-agent-sdk-$PACKAGE/claude" 2>/dev/null | sort -V | tail -1)
fi
if [ -z "$src" ] || [ ! -x "$src" ]; then echo "Claude Code is not in $APP/node_modules (pnpm install first)." >&2; exit 1; fi
# One file; a folder per content hash, so the link moves to a new version in one step (no moment without it) and a
# turn that started on the old one keeps its open file.
if [ "$os" = Darwin ]; then
  group=wheel
  default_dest=/Library/TaskdeskServer/bin/claude
  default_lib=/Library/TaskdeskServer/claude
  owner=(stat -f %u)
else
  group=root
  default_dest=/usr/local/bin/claude
  default_lib=/usr/local/lib/taskdesk-claude
  owner=(stat -c %u)
fi
DEST=${CLAUDE_DEST:-$default_dest}
ROOTLIB=${CLAUDE_LIB:-$default_lib}
hash=$(node -e '
  const crypto = require("node:crypto");
  const fs = require("node:fs");
  console.log(crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex").slice(0, 16));
' "$src")
LIB=$ROOTLIB/$hash
if [ -x "$LIB/claude" ] && [ "$(readlink "$DEST" 2>/dev/null)" = "$LIB/claude" ] && [ "$("${owner[@]}" "$LIB/claude")" = 0 ]; then
  echo "Claude Code $("$DEST" --version 2>/dev/null | head -1)"
  exit 0
fi
install -d -m 0755 -o root -g "$group" "$ROOTLIB"
if [ "$os" = Darwin ] && [ -z "${CLAUDE_DEST:-}" ]; then
  install -d -m 0755 -o root -g "$group" "$(dirname "$DEST")"
fi
rm -rf "$LIB.new"
install -d -m 0755 -o root -g "$group" "$LIB.new"
install -m 0755 -o root -g "$group" "$src" "$LIB.new/claude"
rm -rf "$LIB"
mv "$LIB.new" "$LIB"
ln -sfn "$LIB/claude" "$DEST.new"
node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$DEST.new" "$DEST"
for d in "$ROOTLIB"/*; do [ "$d" = "$LIB" ] || rm -rf "$d"; done
echo "Claude Code $("$DEST" --version 2>/dev/null | head -1) installed"
