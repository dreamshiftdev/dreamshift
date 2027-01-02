// A restart while a message waits behind a transcribing voice message or a new task's setup (voiceGate): the waiting
// message must still be delivered after the restart, in order and once, unless Stop held it in Task.unread first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-voicerestart-'));
process.on('exit', () => {
  fs.rmSync(root, { recursive: true, force: true });
});

const wav = (seconds: number) => {
  const data = Math.round(seconds * 16000) * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
};

function makeSandbox(name: string) {
  const dir = path.join(root, name);
  const data = path.join(dir, 'data');
  const work = path.join(dir, 'work');
  const log = path.join(dir, 'msgs.log');
  for (const d of [path.join(data, 'events'), work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam' }));

  const fake = path.join(dir, 'fake.mjs');
  fs.writeFileSync(
    fake,
    `import fs from 'node:fs';
import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = 's1';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user') {
    const judge = process.env.FAKE_JUDGE === '1';
    if (!judge) fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.message.content) + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i1' });
    out({ ...m, session_id: sid, isReplay: true });
    const text = judge ? JSON.stringify({ action: 'escalate', message: '', reason: 'done' }) : 'ok';
    out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a' + Math.random() });
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: text, session_id: sid, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r' + Math.random() });
  }
});
process.stdin.on('end', () => process.exit(0));
`,
  );
  const sh = path.join(dir, 'claude');
  fs.writeFileSync(
    sh,
    `#!/bin/bash\ncase " $* " in *" --no-session-persistence "*) FAKE_JUDGE=1 exec '${process.execPath}' '${fake}' "$@" ;; *) exec '${process.execPath}' '${fake}' "$@" ;; esac\n`,
    { mode: 0o755 },
  );

  const env: Record<string, string | undefined> = {
    ...process.env,
    TASKDESK_DATA: data,
    HOME: dir,
    TASKDESK_MODE: '',
    TASKDESK_MOBILE: '0',
    TASKDESK_ACCOUNT_USAGE: 'off',
    TASKDESK_JUDGE_TIMEOUT_MS: '500',
    TASKDESK_CLAUDE: sh,
  };
  delete env.TASKDESK_SOCKET;
  delete env.TASKDESK_ADMIN_SOCKET;

  const runChild = (code: string) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: process.cwd(),
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 25_000,
    });
    assert.equal(r.status, 0, `child failed (status=${r.status}, signal=${r.signal}):\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
    return r.stdout.trim().split('\n').at(-1) ?? '';
  };

  const reads = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const parsed = JSON.parse(line);
            return typeof parsed === 'string' ? parsed : JSON.stringify(parsed);
          })
      : [];

  return { data, work, log, runChild, reads };
}

function countOccurrences(haystack: string, needle: string) {
  return haystack.split(needle).length - 1;
}

function assertOrderedOnce(messages: string[], first: string, second: string) {
  const combined = messages.join('\n');
  assert.equal(countOccurrences(combined, first), 1, `expected "${first}" once in ${JSON.stringify(messages)}`);
  assert.equal(countOccurrences(combined, second), 1, `expected "${second}" once in ${JSON.stringify(messages)}`);
  assert.ok(combined.indexOf(first) < combined.indexOf(second), `expected "${first}" before "${second}" in ${JSON.stringify(messages)}`);
}

test('restart while a typed follow-up waits behind a transcribing voice message delivers both in order once', () => {
  const sb = makeSandbox('voice-and-followup');
  const voiceText = 'check the build log';
  const followUp = 'and report any warnings';

  const { taskId, followUpId } = JSON.parse(
    sb.runChild(`
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import * as voice from './server/voice.ts';
      import { send } from './server/runner.ts';
      voice._resetVoice(() => new Promise(() => {}));
      const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(sb.work)}, model: 'opus' });
      store.updateTask(t.id, { status: 'input', pending: 'done' });
      const v = voice.saveVoice(Buffer.from(${JSON.stringify([...wav(2)])}), null);
      voice.claimVoice(v.id, t.id);
      void send(t.id, '', 'continue', 'person', undefined, { voice: v });
      void send(t.id, ${JSON.stringify(followUp)}, 'continue', 'person');
      await until('both user events persisted', () => store.getEvents(t.id).filter((e) => e.kind === 'user').length === 2, 5000);
      const follow = store.getEvents(t.id).find((e) => e.kind === 'user' && e.text === ${JSON.stringify(followUp)});
      store.flushTasks();
      console.log(JSON.stringify({ taskId: t.id, followUpId: follow.id }));
      process.exit(0);
    `),
  ) as { taskId: string; followUpId: string };

  const afterRecover = JSON.parse(
    sb.runChild(`
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import * as voice from './server/voice.ts';
      import { recover, isRunning } from './server/runner.ts';
      voice._resetVoice(async () => ${JSON.stringify(voiceText)});
      recover();
      await until('both messages reached fake Claude and turn settled', async () => {
        const fs = await import('node:fs');
        if (!fs.existsSync(${JSON.stringify(sb.log)})) return false;
        const txt = fs.readFileSync(${JSON.stringify(sb.log)}, 'utf8');
        return txt.includes(${JSON.stringify(voiceText)}) && txt.includes(${JSON.stringify(followUp)}) && store.getTask(${JSON.stringify(taskId)})?.status === 'input' && !isRunning(${JSON.stringify(taskId)});
      }, 10_000);
      const follow = store.getEvents(${JSON.stringify(taskId)}).find((e) => e.id === ${JSON.stringify(followUpId)});
      store.flushTasks();
      console.log(JSON.stringify({ waiting: !!follow?.waiting }));
      process.exit(0);
    `),
  ) as { waiting: boolean };

  const firstReads = sb.reads();
  assertOrderedOnce(firstReads, voiceText, followUp);
  assert.equal(afterRecover.waiting, false, 'waiting flag should be cleared after delivery');

  sb.runChild(`
    import * as voice from './server/voice.ts';
    import { recover } from './server/runner.ts';
    voice._resetVoice(async () => ${JSON.stringify(voiceText)});
    recover();
    // allow: confirm a second recover() does not re-deliver messages
    await new Promise((r) => setTimeout(r, 600));
    process.exit(0);
  `);
  assert.deepEqual(sb.reads(), firstReads, 'second recover() must not re-deliver messages');
});

test('restart while a second message waits behind a held new-chat prompt delivers both in order without duplicates', () => {
  const sb = makeSandbox('held-new-chat');
  const firstPrompt = 'set up the test suite';
  const followUp = 'use node built-in test runner';

  const taskId = sb.runChild(`
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send } from './server/runner.ts';
    const t = store.createTask({ prompt: ${JSON.stringify(firstPrompt)}, cwd: ${JSON.stringify(sb.work)}, model: 'opus' });
    void send(t.id, ${JSON.stringify(firstPrompt)}, 'continue', 'person', undefined, { hold: new Promise(() => {}) });
    void send(t.id, ${JSON.stringify(followUp)}, 'continue', 'person');
    await until('both user events persisted', () => store.getEvents(t.id).filter((e) => e.kind === 'user').length === 2, 5000);
    store.flushTasks();
    console.log(t.id);
    process.exit(0);
  `);

  const result = JSON.parse(
    sb.runChild(`
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import { recover, isRunning } from './server/runner.ts';
      recover();
      await until('both messages reached fake Claude and turn settled', async () => {
        const fs = await import('node:fs');
        if (!fs.existsSync(${JSON.stringify(sb.log)})) return false;
        const txt = fs.readFileSync(${JSON.stringify(sb.log)}, 'utf8');
        return txt.includes(${JSON.stringify(firstPrompt)}) && txt.includes(${JSON.stringify(followUp)}) && store.getTask(${JSON.stringify(taskId)})?.status === 'input' && !isRunning(${JSON.stringify(taskId)});
      }, 10_000);
      const users = store.getEvents(${JSON.stringify(taskId)}).filter((e) => e.kind === 'user');
      store.flushTasks();
      console.log(JSON.stringify({ userCount: users.length, waiting: users.some((e) => !!e.waiting) }));
      process.exit(0);
    `),
  ) as { userCount: number; waiting: boolean };

  assertOrderedOnce(sb.reads(), firstPrompt, followUp);
  assert.equal(result.userCount, 2, 'must not duplicate the first user event');
  assert.equal(result.waiting, false, 'waiting flags should be cleared after delivery');
});

test('Stop before restart clears waiting and leaves the follow-up queued in Task.unread without auto-delivering', () => {
  const sb = makeSandbox('stop-before-restart');
  const followUp = 'and use the staging database';

  const beforeRestart = JSON.parse(
    sb.runChild(`
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import * as voice from './server/voice.ts';
      import { send, stop } from './server/runner.ts';
      voice._resetVoice((_wav, _lang, _person, signal) => new Promise((_res, rej) => {
        signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true });
      }));
      const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(sb.work)}, model: 'opus' });
      store.updateTask(t.id, { status: 'input', pending: 'done' });
      const v = voice.saveVoice(Buffer.from(${JSON.stringify([...wav(2)])}), null);
      voice.claimVoice(v.id, t.id);
      const s1 = send(t.id, '', 'continue', 'person', undefined, { voice: v });
      const s2 = send(t.id, ${JSON.stringify(followUp)}, 'continue', 'person');
      await until('follow-up event in chat', () => store.getEvents(t.id).some((e) => e.kind === 'user' && e.text === ${JSON.stringify(followUp)}), 5000);
      stop(t.id);
      await Promise.all([s1, s2]);
      const follow = store.getEvents(t.id).find((e) => e.kind === 'user' && e.text === ${JSON.stringify(followUp)});
      const unread = store.getTask(t.id)?.unread?.map((u) => u.text) ?? [];
      store.flushTasks();
      console.log(JSON.stringify({ waiting: !!follow?.waiting, unread }));
      process.exit(0);
    `),
  ) as { waiting: boolean; unread: string[] };

  assert.equal(beforeRestart.waiting, false, 'Stop must clear waiting');
  assert.deepEqual(beforeRestart.unread, [followUp]);

  sb.runChild(`
    import * as voice from './server/voice.ts';
    import { recover } from './server/runner.ts';
    voice._resetVoice(async () => 'should not be called');
    recover();
    // allow: confirm a stopped follow-up does not auto-deliver after recover()
    await new Promise((r) => setTimeout(r, 600));
    process.exit(0);
  `);
  assert.deepEqual(sb.reads(), [], 'stopped follow-up must not auto-deliver on restart');
});
