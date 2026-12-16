# Server Security

Server Security keeps a Taskdesk server up to date and watches what the internet can reach. It is optional and recommended. You turn it on in the server's setup ("Server security") or in Settings › Server › Security.

> **No guarantee.** Server Security lowers the risk; it does not make a server secure. You stay responsible for your server and should check that what it does fits you. It never looks at your own projects, your keys or your cloud accounts.

## What it does

Two layers, both on the server itself:

1. **The base layer** (no AI, no tokens, works without a model account): the firewall and SSH rules of the hardening (`scripts/server/harden.sh`), security updates with a safety delay, reboots only in a quiet window, and an hourly scan.
2. **The Server Security bot** (optional): woken only when the scan finds something new. It judges what really matters on this server and fixes it through a fixed list of allowed actions. It never gets root.

The three choices in the setup:

| Choice | Base layer | Bot |
| --- | --- | --- |
| Taskdesk takes care of it (recommended) | on | on |
| Base layer only | on | off |
| I'll take care of it myself | off | off |

## The scan

`scripts/server/scan.sh`, run as root every hour by `taskdesk-security-scan.timer` (a random minute per server). It changes nothing and does nothing while Server Security is off. It looks at:

- Ubuntu's pending updates (security ones marked), the running kernel and whether a reboot is pending.
- Trivy (pinned in `scripts/server/trivy.sh`, checksum checked, installed on first use) on the host's packages and binaries, and on the images of every running container (system Docker and each person's rootless Docker).
- Which program listens on a port the internet reaches (the same check as the port table of the hardening, `scripts/server/secure.mjs`), and which package it belongs to.
- The CISA list of known exploited vulnerabilities (KEV), once a day.

`scripts/server/scan.mjs` turns this into `/var/lib/taskdesk-security/scan.json` (readable by the service; it names packages and ports, never a secret). `sudo scripts/server/scan.sh --show` prints a summary.

### What a finding means here

One finding is one package at one version in one place (the host, one image, the running kernel) with all its CVEs. Its `level`:

| Level | When |
| --- | --- |
| `act` | in KEV (known exploited); or a fix exists and the internet reaches it (HIGH or CRITICAL); or a CRITICAL host package with a fix; or the running kernel has a CRITICAL issue that a reboot into the installed newer kernel fixes |
| `watch` | a fix exists but nothing reaches it from the internet; or CRITICAL without a fix yet |
| `info` | the rest, and whatever an ignore entry covers |

`exposed` is a fact, not a guess: a host package owns a program that listens on a port the internet reaches, or a container publishes a port on a public address (Docker's published ports bypass ufw). Most findings on a typical server are `watch` or `info`: libraries in images whose containers only listen on 127.0.0.1, tools that never listen. That is the point of the levels: only `act` is worth anyone's time now.

Ignore entries: `/etc/taskdesk/security-ignore` (one line `<target regex> <package regex>  # why`, for an admin) and the bot's own entries (30 days, with a reason). A KEV finding is never ignored.

## What leaves the server

The scan downloads Trivy's vulnerability database (mirror.gcr.io, once a day), the KEV list (cisa.gov, once a day) and Trivy itself once (github.com). Nothing about the server is sent anywhere. See [security-model.md](security-model.md).
