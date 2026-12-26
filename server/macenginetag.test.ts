// A Mac's cleanup sweep finds a chat's leftover processes by TASKDESK_TASK (cleanup.ts). Claude Code sessions and the
// own loop carry it; Antigravity and ACP agents (Kiro, ...) on the Mac must carry it too.
// Here: local (not server mode) Antigravity and ACP turns with heavy slots off, as on a Mac, against fake CLIs that record their tag.
import { test } from "node:test";
import assert from "node:assert/strict";
import { until } from "./testuntil.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-mac-engine-tag-"));
const data = path.join(dir, "data");
const log = path.join(dir, "log");
const work = path.join(dir, "work");
for (const d of [data, path.join(data, "events"), log, work]) fs.mkdirSync(d, { recursive: true });
for (const k of ["TASKDESK_MODE", "TASKDESK_PEOPLE_HOME", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY", "GEMINI_API_KEY", "KIRO_API_KEY"]) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = "0";
process.env.TASKDESK_ACCOUNT_USAGE = "off";
process.env.TASKDESK_RELAY = "off";
process.env.TASKDESK_HEAVY_SLOTS = "0"; // Mac: heavyEngineEnv is empty, so the tag must come from the session env itself.
process.env.TASKDESK_JUDGE_TIMEOUT_MS = "800";

const lines = (name: string) => {
  const file = path.join(log, `${name}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { argv: string[]; task: string | null }) : [];
};

// Fake Antigravity and ACP agents: log argv and TASKDESK_TASK on every start, and answer initialize / session/new / session/prompt.
const fakeAgent = (label: string) => `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
const L = ${JSON.stringify(log)};
const a = process.argv.slice(2);
fs.appendFileSync(L + '/${label}.jsonl', JSON.stringify({ argv: a, task: process.env.TASKDESK_TASK || null }) + '\\n');
if (a[0] !== 'acp') process.exit(0);
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (m.method === 'session/new') out({ jsonrpc: '2.0', id: m.id, result: { sessionId: '${label}-local' } });
  else if (m.method === 'session/prompt') {
    const text = (m.params.prompt || []).map((p) => p.text || '').join('');
    const answer = text.includes('Reply with the JSON object only') ? '{"action":"escalate","reason":"done"}' : '${label} local ran.';
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: '${label}-local', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } } });
    out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
  } else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
});
`;
const fakeKiro = path.join(dir, "fake-kiro");
fs.writeFileSync(fakeKiro, fakeAgent("kiro"), { mode: 0o755 });
process.env.TASKDESK_ACP_KIRO_BIN = fakeKiro;
fs.mkdirSync(path.join(dir, ".local", "bin"), { recursive: true });
fs.writeFileSync(path.join(dir, ".local", "bin", "agy"), fakeAgent("agy"), { mode: 0o755 });

fs.writeFileSync(
  path.join(data, "providers.json"),
  JSON.stringify([
    { id: "kiro", kind: "acp", agent: "kiro", name: "Kiro", models: [""] },
    { id: "antigravity", kind: "antigravity", name: "Google Antigravity", models: [""] },
  ]),
);

const store = await import("./store.ts");
const runner = await import("./runner.ts");

test("a local ACP agent turn carries TASKDESK_TASK, so cleanup finds what it leaves running", async () => {
  const t = store.createTask({ prompt: "fix it", cwd: work, model: "", provider: "kiro" } as Parameters<typeof store.createTask>[0]);
  await runner.send(t.id, "hello", "continue", "person");
  await until("the ACP turn ran", () => lines("kiro").some((e) => e.argv.includes("acp")), 10_000, {
    detail: () => JSON.stringify({ log: lines("kiro"), events: store.getEvents(t.id) }),
  });
  assert.ok(lines("kiro").some((e) => e.task === t.id), "the ACP session carries the task's cleanup tag");
});

test("a local Antigravity turn carries TASKDESK_TASK, so cleanup finds what it leaves running", async () => {
  const t = store.createTask({ prompt: "fix it", cwd: work, model: "", provider: "antigravity" } as Parameters<typeof store.createTask>[0]);
  await runner.send(t.id, "hello", "continue", "person");
  await until("the Antigravity turn ran", () => lines("agy").some((e) => e.argv.includes("acp")), 10_000, {
    detail: () => JSON.stringify({ log: lines("agy"), events: store.getEvents(t.id) }),
  });
  assert.ok(lines("agy").some((e) => e.task === t.id), "the Antigravity session carries the task's cleanup tag");
});
