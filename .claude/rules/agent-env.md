---
paths:
  - "server/env.ts"
  - "server/env.test.ts"
  - "deploy/taskdesk-as"
  - "scripts/install-server.sh"
---

The agent environment: one server-wide set of variables that every session Taskdesk starts gets, whatever the engine (Claude Code, Codex, Antigravity, the ACP agents, and any later one), plus every terminal and dev server. It exists for limits that must hold for all agents at once, first `VITEST_MAX_WORKERS` (git hooks running `vitest --changed` in many tasks at once once kept an 8-core server at 99 % CPU, because only Claude read the limit from `~/.claude/settings.json`). Jest has no variable for `--maxWorkers`; the lower CPU priority below covers it.

- One file, the single source: `/etc/taskdesk-agent-env` on a server (root-owned, 0644, outside the 0700 `/etc/taskdesk` so a single-user service can read it), `<data>/agent-env` elsewhere, `TASKDESK_AGENT_ENV_FILE` for a test instance (`agentEnvFile` in `server/env.ts`). `K=V` lines, `#` comments, one pair of quotes around a value goes; names `^[A-Z_][A-Z0-9_]{0,63}$`, never the names the wrapper sets (HOME, PATH, …), `LD_*`, `TASKDESK_*`, `BASH_ENV`, `ENV` or a secret's name (`AGENT_ENV_SKIP`); values up to 1024 characters, at most 64 lines. Not for keys: on a shared server the values are unit properties, which every local user can read.
- `install-server.sh` writes it once with defaults sized to the machine (`VITEST_MAX_WORKERS`, `_THREADS`, `_FORKS` = cores / 2 − 1, at least 1) and never over an admin's edits.
- Shared server: the run-as wrapper reads it as root (`read_agent_env` in `deploy/taskdesk-as`: only a plain root file nobody else can write, else a note and nothing; a bad line is skipped with a note, a session never fails over it) and puts it into every unit it starts, the incognito boxes too, before the service's own `--env` pairs (those win). Every unit also runs below the service: `Nice=10`, `CPUWeight=50` (`AGENT_PRIORITY`).
- Single user: `cleanEnv` adds it (read again when the file's mtime changes), so the sessions, terminals and commands this service starts get it; a caller's `extra` still wins. No priority change there.
- Claude Code reads the same value from here; a person's `~/.claude/settings.json` `env` stays theirs, for Claude only.
- Tests: `server/env.test.ts` (the parser, cleanEnv, and the wrapper's bash function run against the same file, its skip list equal to `AGENT_ENV_SKIP`, both units with the env and the priority).
