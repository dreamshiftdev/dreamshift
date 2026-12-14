import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { until } from "./testuntil.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-stopqueued-"));
const log = path.join(dir, "log");
const work = path.join(dir, "work");
for (const d of [path.join(dir, "data", "events"), work]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, "data");
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = "0";
process.env.TASKDESK_ACCOUNT_USAGE = "off";
process.env.TASKDESK_JUDGE_TIMEOUT_MS = "500";

const fake = path.join(dir, "fake.mjs");
fs.writeFileSync(
  fake,
  `import fs from "node:fs"; import readline from "node:readline";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const sid = "s-stopqueued";
const exitDelay = Number(process.env.FAKE_EXIT_DELAY_MS || "600");
let timer = null;
const scheduleExit = () => {
  if (timer) return;
  timer = setTimeout(() => process.exit(0), exitDelay);
};
process.on("SIGTERM", scheduleExit);
process.on("SIGINT", scheduleExit);
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_request" && m.request?.subtype === "initialize") {
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: "default", available_output_styles: [] } } });
  } else if (m.type === "control_request") {
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
  } else if (m.type === "user") {
    const content = m.message?.content;
    if (typeof content === "string" && content.includes("SLOW_EXIT")) {
      scheduleExit();
      out({ type: "system", subtype: "init", session_id: sid, mcp_servers: [], tools: [], model: "x", cwd: process.cwd(), permissionMode: "bypassPermissions", apiKeySource: "none", slash_commands: [], output_style: "default", uuid: "i" + Math.random() });
      out({ type: "assistant", message: { id: "m0", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: "working" }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: "a" + Math.random() });
      out({ type: "result", subtype: "success", is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: "working", session_id: sid, total_cost_usd: 0, usage: {}, uuid: "r" + Math.random() });
      return;
    }
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(content) + "\\n");
    out({ type: "system", subtype: "init", session_id: sid, mcp_servers: [], tools: [], model: "x", cwd: process.cwd(), permissionMode: "bypassPermissions", apiKeySource: "none", slash_commands: [], output_style: "default", uuid: "i" + Math.random() });
    out({ type: "assistant", message: { id: "m1", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: "ok" }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: "a" + Math.random() });
    out({ type: "result", subtype: "success", is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: "ok", session_id: sid, total_cost_usd: 0, usage: {}, uuid: "r" + Math.random() });
  }
});
process.stdin.on("end", scheduleExit);
`
);

const sh = path.join(dir, "claude");
fs.writeFileSync(sh, `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} "$@"\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = sh;

const store = await import("./store.ts");
const runner = await import("./runner.ts");

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reads = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);
const findUserEvent = (taskId: string, text: string) =>
  [...store.getEvents(taskId)].reverse().find((e) => e.kind === "user" && e.text === text);

test("message sent right after Stop stays queued until engine exits and starts next turn", async () => {
  const t = store.createTask({ prompt: "p", cwd: work, model: "opus" });
  void runner.send(t.id, "SLOW_EXIT", "continue", "person");
  await wait(120);
  runner.stop(t.id);
  await wait(20);
  void runner.send(t.id, "next message after stop", "continue", "person");
  await until("post-stop user event appears", () => !!findUserEvent(t.id, "next message after stop"));
  const ev = findUserEvent(t.id, "next message after stop")!;
  const postEv = store.getEvents(t.id).find((e) => e.id === ev.id);
  assert.equal(postEv?.kind === "user" ? postEv.queued : undefined, true);
  await until("post-stop message runs after stopped turn ends", () => reads().some((r) => r.includes("next message after stop")));
});
