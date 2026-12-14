# shellcheck shell=bash
# Whether a server updates by itself (the update timer and path unit of install-server.sh), shared by install-server.sh
# and update-server.sh (sourced, not run). TASKDESK_AUTO_UPDATE=0 turns it off, any other value on. The choice is kept in
# /etc/taskdesk/auto-update (the word off; no file = on): every update runs install-server.sh again without the
# variable, and without the file the first one would set the timer up again. The app's switch
# (/var/lib/taskdesk-update/auto) is another thing: it only pauses the timer, Update now still works.

# td_auto_update <file>: prints on or off. TASKDESK_AUTO_UPDATE=0 writes off into the file, another value removes it,
# unset (or empty) reads it. It prints nothing else: update-server.sh --auto keeps any output of a run as last.log.
td_auto_update() {
  local file="$1"
  case "${TASKDESK_AUTO_UPDATE:-}" in
    0) { mkdir -p "$(dirname "$file")" && printf 'off\n' >"$file" && chmod 0644 "$file"; } 2>/dev/null || true
       printf 'off\n' ;;
    '') if [ "$({ tr -d ' \t\r\n' <"$file"; } 2>/dev/null || true)" = off ]; then printf 'off\n'; else printf 'on\n'; fi ;;
    *) rm -f "$file" 2>/dev/null || true; printf 'on\n' ;;
  esac
}
