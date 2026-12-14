// Agent sessions date "today" where the person is (#2864): every session gets TZ = the person's Settings timeZone,
// never the service's own zone, so Claude Code's "today" and `date` in its shell are the person's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

process.env.TZ = 'UTC'; // the service runs on a UTC server (the issue's repro)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sessionzone-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
delete process.env.TASKDESK_MODE; // one computer, not a server
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
// A Claude login, so the turn and the one-shot go to Claude Code (accounts.ts cliLogin).
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'p@example.com' } }));
// The fake Claude records the TZ it was started with in its working folder, then ends (only the start counts here).
fs.writeFileSync(path.join(dir, 'fake-claude'), `#!/bin/bash\nprintf '%s\\n' "$TZ" >> "$PWD/tz"\nexit 1\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = path.join(dir, 'fake-claude');

const store = await import('./store.ts');
const { send, askSmall } = await import('./runner.ts');
const { saveSettings } = await import('./settings.ts');

const linesOf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);

test("a Claude Code turn on a UTC service gets the person's zone as TZ, and the next turn a new zone", async () => {
  // Given: a person in Los Angeles, a task in its own folder
  const work = fs.mkdtempSync(path.join(dir, 'work-'));
  const lines = () => linesOf(path.join(work, 'tz'));
  saveSettings({ timeZone: 'America/Los_Angeles' });
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus' });
  try {
    // When: one turn, then the person moves to Tokyo, then the next turn
    await send(task.id, 'what is the date?', 'continue');
    await until('the first turn started', () => lines().length >= 1);
    saveSettings({ timeZone: 'Asia/Tokyo' });
    await send(task.id, 'and now?', 'continue');
    await until('the second turn started', () => lines().length >= 2);
    // Then
    assert.deepEqual(lines(), ['America/Los_Angeles', 'Asia/Tokyo']);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test("a one-shot about the task gets the person's zone as TZ", async () => {
  // Given: a person in Los Angeles and a task; on one computer askSmall runs in HOME, so the fake writes HOME/tz
  const file = path.join(dir, 'tz');
  saveSettings({ timeZone: 'America/Los_Angeles' });
  const task = store.createTask({ prompt: 'p', cwd: fs.mkdtempSync(path.join(dir, 'work-')), model: 'opus' });
  try {
    // When: the fake exits 1, so the SDK may reject
    await askSmall('Answer yes.', 'yes?', task).catch(() => '');
    // Then
    assert.deepEqual(linesOf(file), ['America/Los_Angeles']);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(task.cwd, { recursive: true, force: true });
  }
});
