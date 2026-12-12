# shellcheck shell=bash
# Running agent sessions of the Taskdesk service on a Mac, shared by update-mac.sh and install.sh (sourced, not run).
# A restart of the service ends the sessions it runs (local tasks, and the sessions it runs for a Taskdesk server):
# an automatic update waits for a moment without one, and checks again right before the restart itself, since the
# install between the first check and the restart takes minutes and a session may start meanwhile (12.12.2026: two
# updates found none at their start and still ended sessions that began during the install).

# td_sessions_running: true when the service (launchd job dev.taskdesk.service) has a Claude Code session as a child.
td_sessions_running() {
  local pid
  pid="$(launchctl list 2>/dev/null | awk -v l="${TD_SERVICE_LABEL:-dev.taskdesk.service}" '$3 == l { print $1 }')"
  [ -n "$pid" ] && [ "$pid" != - ] && pgrep -P "$pid" -f '(^|/)claude ' >/dev/null 2>&1
}

# td_wait_sessions <deadline, epoch seconds>: waits while a session runs; 0 once none runs, 1 at the deadline.
td_wait_sessions() {
  local until="$1" poll="${TASKDESK_SESSION_POLL:-5}"
  while td_sessions_running; do
    [ "$(date +%s)" -ge "$until" ] && return 1
    sleep "$poll"
  done
  return 0
}
