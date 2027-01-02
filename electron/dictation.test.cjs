const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const Module = require('node:module');
const { until } = require('../server/testuntil.ts');

process.env.HOME = process.env.USERPROFILE = fs.mkdtempSync(`${os.tmpdir()}/td-dictation-`); // dictation.cjs reads the home folder
const on = {};
const page = [];
const noop = () => {};
let overlay;
class BrowserWindow {
  constructor() { overlay = this; this.webContents = { on: noop, send: noop }; }
  isDestroyed() { return false; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setIgnoreMouseEvents() {} loadFile() {} on() {} setBounds() {} showInactive() {} hide() {}
}
const screen = { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) };
const electron = { BrowserWindow, app: {}, globalShortcut: { register: () => true, unregister: noop }, ipcMain: { on: (ch, f) => (on[ch] = f) }, screen };
const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? electron : load(request, ...rest));
const { setup } = require('./dictation.cjs');

test('the written text stays when the last transcription request fails', async (t) => {
  t.mock.method(global, 'fetch', async () => { throw new Error('no service'); });
  let failing = false;
  const transcribe = async () => { if (failing) throw new Error('speech stopped'); return { text: 'first words' }; };
  const executeJavaScript = async (js) => (page.push(JSON.parse(js.match(/detail:(\{.*?\})\}/)?.[1] ?? '{}')), js.includes('"final"') ? 'inserted' : 'composer');
  const main = { isDestroyed: () => false, isFocused: () => true, isVisible: () => true, webContents: { executeJavaScript } };
  const dictation = setup({ getMainWindow: () => main, askMic: false, apple: { status: async () => ({ available: true }), transcribe } });
  await new Promise(setImmediate); // apple.status() answers
  dictation.toggle('page');
  const speak = (chunks, peak) => { for (let i = 0; i < chunks; i++) on['dict:audio']({ sender: overlay.webContents }, { pcm: new Int16Array(1600).buffer, peak }); };
  speak(45, 0.5);
  speak(6, 0); // a pause ends the first piece
  await until('the live text', () => page.some((p) => p.text === 'first words'), 10_000);
  failing = true;
  speak(10, 0.5);
  dictation.stop();
  on['dict:ended']({ sender: overlay.webContents });
  const end = () => page.find((p) => p.phase === 'final' || p.phase === 'cancel');
  await until('the end of the dictation', end, 10_000);
  assert.deepEqual([end().phase, end().text], ['final', 'first words']);
});
