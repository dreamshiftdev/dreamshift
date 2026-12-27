#!/usr/bin/env bash
# Exit 0 when this workflow already had its scheduled run tonight. The nightly builds have a cron time every hour of the
# night, since GitHub starts scheduled runs hours late and drops most of them: the first that starts does the night's build, the others
# stop here. A cancelled run does not count; an answer GitHub does not give means "not yet" (exit 1).
# Usage: ran-tonight.sh <workflow file>. Env: REPO, GH_TOKEN (actions: read), GITHUB_RUN_ID.
set -euo pipefail
since="$(date -u -d '12 hours ago' +%Y-%m-%dT%H:%M:%SZ)"
ran="$(gh api "repos/${REPO:?}/actions/workflows/${1:?}/runs?event=schedule&created=>=$since&per_page=20" \
  --jq ".workflow_runs[] | select(.id < ${GITHUB_RUN_ID:?} and .conclusion != \"cancelled\") | .html_url")" || exit 1
[ -n "$ran" ] || exit 1
echo "Tonight's scheduled run was ${ran%%$'\n'*}"
