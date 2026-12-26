---
paths:
  - server/env.ts
  - server/telemetry.test.ts
  - kit/test/telemetry.test.mjs
  - kit/connectors/*.json
---

# Telemetry is off by default

Everything Dreamshift installs, bundles or starts runs with the tool's telemetry, error reporting and feedback off. Checked against each tool's own documentation (2026-12-26).

- **Environment of every session, terminal and command** (`cleanEnv`, `TELEMETRY_OFF` in `server/env.ts`): `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `DO_NOT_TRACK`, `CUA_DRIVER_RS_TELEMETRY_ENABLED=0`. A parent shell's value never wins; a caller's `extra` does. Claude Code's umbrella switch also stops its auto-update and feature-flag fetching (Remote Control is then unavailable); Dreamshift does not use either. The run-as wrapper, the Mac and other places forward every `CLAUDE_CODE_*` variable, so the switch reaches a session run as another user too.
- **Codex** (`CODEX_TELEMETRY_OFF`, `codexTelemetryArgs` in `server/env.ts`): `analytics.enabled=false`, `feedback.enabled=false`, `otel.metrics_exporter="none"` in the config of every turn and on every app-server command line (Codex config reference).
- **Connectors of the kit**: `kit/connectors/*.json` are all audited in `kit/test/telemetry.test.mjs` (flags or env where the tool has a switch, a note where it has no telemetry, vendor-run ones are not ours). A new setup fails that test until it is audited. Connectors from a registry start with the environment above, so they get `DO_NOT_TRACK=1`.
- **Spawn sites** are scanned by `server/telemetry.test.ts` (Codex app-server, CUA driver).
- **Training on a person's data** is an account setting at the AI provider (Anthropic, OpenAI, Google, OpenRouter, …); Dreamshift cannot switch it with an env variable or a flag. A provider's page for it belongs into the sign-in help of that provider.
