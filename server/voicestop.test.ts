// Stop while a voice message is transcribed: the transcription ends (as with Cancel), the agent never acts on it, the
// bubble says Stopped (Transcribe again sends it), the task stays stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-voicestop-'));
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [path.join(dir, 'data', 'events'), work]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '500';

// A fake Claude Code: logs each message it reads and answers "ok".
const fake = path.join(dir, 'fake.mjs');
fs.writeFileSync(fake, `import fs from 'node:fs'; import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); const sid = 's1';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  else if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  else if (m.type === 'user') {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.message.content) + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i1' });
    out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a' + Math.random() });
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: 'ok', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r' + Math.random() });
  }
});
process.stdin.on('end', () => process.exit(0));
`);
const sh = path.join(dir, 'claude');
fs.writeFileSync(sh, `#!/bin/bash\nexec '${process.execPath}' '${fake}' "$@"\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = sh;

const store = await import('./store.ts');
const voice = await import('./voice.ts');
const { send, stop, retryVoiceMessage } = await import('./runner.ts');
const { giveBack } = await import('./giveback.ts');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reads = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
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
/** An idle task and a voice message to it (dictated text when `asText`) whose transcription ends at `release()` (or
 *  when it is aborted). `started()`: the transcription began. */
function voiceToIdle(said: string, { asText = false } = {}) {
  fs.writeFileSync(log, '');
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  const aborted: boolean[] = [];
  let calls = 0;
  voice._resetVoice(async (_wav, _lang, _person, signal) => {
    calls++;
    signal.addEventListener('abort', () => aborted.push(true), { once: true });
    await slow;
    return said;
  });
  const t = store.createTask({ prompt: 'p', cwd: work, model: 'opus' });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  const v = voice.saveVoice(wav(2), null);
  voice.claimVoice(v.id, t.id);
  const sending = send(t.id, '', 'continue', 'person', undefined, { voice: asText ? { ...v, asText: true } : v });
  return { id: t.id, sending, release, aborted, started: () => calls > 0 };
}
/** The user event with this text, once the clock moved past it: a Stop now comes after it (the voice gate compares times). */
const sentBefore = (id: string, text: string) => store.getEvents(id).find((e) => e.kind === 'user' && e.text === text && Date.now() > e.at);
const userEv = (id: string) => store.getEvents(id).find((e) => e.kind === 'user' && e.voice);
const stoppedRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity' && e.text === 'Stopped').length;

test('Stop while a voice message is transcribed: the transcription ends, no turn starts, the bubble says Stopped, the task stays stopped', async () => {
  const { id, sending, aborted } = voiceToIdle('please delete the build folder');
  await wait(200);
  assert.equal(store.getTask(id)?.status, 'working');
  stop(id);
  await sending;
  assert.deepEqual(aborted, [true], 'the engine was not stopped');
  const ev = userEv(id);
  assert.ok(ev?.kind === 'user' && ev.voice?.state === 'failed');
  assert.equal(ev.voice?.error, voice.STOPPED);
  await wait(1000);
  assert.deepEqual(reads(), [], 'the agent read the message sent before Stop');
  assert.equal(store.getTask(id)?.status, 'input');
  assert.equal(store.getTask(id)?.pending, 'stopped');
  assert.equal(stoppedRows(id), 1);
});

test('Transcribe again after a Stop: the agent gets the whole voice message, as the first time', async () => {
  const { id, sending, release } = voiceToIdle('please list the build folder');
  await wait(200);
  stop(id);
  await sending;
  release();
  const ev = userEv(id)!;
  assert.equal(retryVoiceMessage(id, ev.id), null);
  await until('Transcribe again reached the agent', () => reads().length > 0);
  assert.match(reads()[0], /please list the build folder/);
  assert.doesNotMatch(reads()[0], /was transcribed again/, 'the agent never read it before');
});

test('a message typed after Stop, while the voice message is still transcribed, still runs, and the voice message is not sent as one', async () => {
  const { id, sending, release } = voiceToIdle('please delete the build folder');
  await wait(200);
  stop(id);
  await wait(5);
  const typed = send(id, 'never mind, just list the files', 'continue', 'person');
  release();
  // A send that starts a turn resolves only when the turn has ended: the test waits for what the agent read.
  void sending;
  void typed;
  await until('the message sent after Stop reached the agent', () => reads().length > 0);
  await wait(500);
  // Only the typed message is sent; the voice message is at most in the conversation a new session is handed.
  assert.equal(reads().length, 1);
  assert.match(reads()[0], /never mind, just list the files"$/);
  assert.doesNotMatch(reads()[0], /^"please delete/);
});

test('a voice message with no Stop reaches the agent once it is transcribed', async () => {
  const { id, sending, release } = voiceToIdle('please list the build folder');
  await wait(200);
  release();
  void sending;
  await until('the agent read the voice message', () => reads().length > 0);
  assert.match(reads()[0], /please list the build folder/);
  assert.equal(stoppedRows(id), 0);
});

test('Stop while a typed message waits behind a voice message: it leaves the chat', async () => {
  // Given
  const { id, sending, started } = voiceToIdle('please delete the build folder');
  await until('the transcription started', started);
  const typed = send(id, 'and update the docs', 'continue', 'person');
  await until('the typed message is in the chat', () => sentBefore(id, 'and update the docs'));
  // When
  stop(id);
  await sending;
  await typed;
  // Then
  assert.deepEqual(
    { inChat: store.getEvents(id).some((e) => e.kind === 'user' && e.text === 'and update the docs'), back: giveBack(id, ''), read: reads() },
    { inChat: false, back: ['and update the docs'], read: [] },
  );
});

test('Stop while dictated text is still written down: its bubble stays, Stopped', async () => {
  // Given
  const { id, sending, started } = voiceToIdle('please delete the build folder', { asText: true });
  await until('the transcription started', () => started() && (userEv(id)?.at ?? Infinity) < Date.now());
  // When
  stop(id);
  await sending;
  // Then
  const ev = userEv(id);
  assert.deepEqual({ inChat: !!ev, error: ev?.kind === 'user' ? ev.voice?.error : undefined, backFor: store.getTask(id)?.backFor }, { inChat: true, error: 'Stopped', backFor: undefined });
});

test('a voice message transcribed while it waits behind another at Stop: its bubble says Stopped', async () => {
  // Given: the first transcription ends only by Stop; the second is done while it waits behind it.
  fs.writeFileSync(log, '');
  let calls = 0;
  voice._resetVoice(async () => (++calls === 1 ? new Promise<string>(() => {}) : 'and the tests'));
  const t = store.createTask({ prompt: 'p', cwd: work, model: 'opus' });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  const [v1, v2] = [voice.saveVoice(wav(2), null), voice.saveVoice(wav(2), null)];
  for (const v of [v1, v2]) voice.claimVoice(v.id, t.id);
  const first = send(t.id, '', 'continue', 'person', undefined, { voice: v1 });
  const second = send(t.id, '', 'continue', 'person', undefined, { voice: v2 });
  await voice.voiceResult(v2.id);
  const e2 = () => store.getEvents(t.id).find((e) => e.kind === 'user' && e.voice?.id === v2.id);
  await until('the clock moved past the second message', () => (e2()?.at ?? Infinity) < Date.now());
  // When
  stop(t.id);
  await first;
  await second;
  // Then
  const ev = e2();
  assert.ok(ev?.kind === 'user' && ev.voice);
  assert.deepEqual({ bubble: { state: ev.voice.state, error: ev.voice.error }, read: reads() }, { bubble: { state: 'failed', error: 'Stopped' }, read: [] });
});

test('exit', () => {
  setTimeout(() => process.exit(0), 100);
});
