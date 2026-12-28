// A failed last transcription keeps the text already written down (dictation.cjs deliverText).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { until } = require('../server/testuntil.ts');

// dictation.cjs reads dictation.json from the home folder when it loads: never the real one.
process.env.HOME = process.env.USERPROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'td-dictation-'));

const on = {};
const noop = () => {};
let overlay;
let states;
class BrowserWindow {
  constructor() {
    overlay = this;
    this.webContents = { on: noop, send: (ch, a) => ch === 'dict:state' && states.push(a.state) };
  }
  isDestroyed() { return false; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} setIgnoreMouseEvents() {} loadFile() {} on() {} setBounds() {} showInactive() {} hide() {}
}
const electron = {
  BrowserWindow,
  app: {},
  globalShortcut: { register: () => true, unregister: noop },
  ipcMain: { on: (ch, f) => (on[ch] = f) },
  screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) },
};
const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? electron : load(request, ...rest));
const { setup } = require('./dictation.cjs');

/** One dictation whose last transcription request fails. Returns what the page got. */
async function dictate(t, { appleOn, written = true, cancel = false }) {
  states = [];
  const page = [];
  let failing = false;
  let asked = 0;
  const words = () => {
    if (failing) throw new Error('speech stopped');
    return asked++ ? 'and more' : 'first words';
  };
  t.mock.method(global, 'fetch', async (url, options) => {
    const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
    if (url.includes('/cleanup')) return reply({ text: JSON.parse(options.body).text });
    if (!options?.body) return reply({ languages: ['en'] });
    try {
      return reply({ text: words() });
    } catch (err) {
      return reply({ error: err.message }, 500);
    }
  });
  const main = {
    isDestroyed: () => false,
    isFocused: () => true,
    isVisible: () => true,
    webContents: {
      executeJavaScript: async (script) => {
        const detail = script.match(/dictation-live',\{detail:(\{.*?\})\}\)/);
        if (detail) page.push(JSON.parse(detail[1]));
        return detail?.[1].includes('"final"') ? 'inserted' : 'composer';
      },
    },
  };
  const dictation = setup({
    serviceUrl: 'http://dictation.invalid',
    getMainWindow: () => main,
    helperPath: '/nonexistent',
    askMic: false,
    apple: { status: async () => ({ available: appleOn }), transcribe: async () => ({ text: words(), locale: 'en_US' }) },
  });
  await new Promise(setImmediate); // apple.status() answers
  dictation.toggle('page');
  const speak = (chunks, peak) => {
    for (let i = 0; i < chunks; i++) on['dict:audio']({ sender: overlay.webContents }, { pcm: new Int16Array(1600).buffer, peak });
  };
  const shown = (text) => until(`live text "${text}"`, () => page.some((p) => p.phase === 'text' && p.text === text), 10_000);
  if (written) {
    speak(45, 0.5);
    speak(6, 0); // a pause ends the first piece
    await shown('first words');
    speak(10, 0.5);
    await shown('first words and more'); // the live text of the tail
  }
  failing = true;
  speak(10, 0.5);
  dictation.stop();
  if (cancel) dictation.cancel();
  on['dict:ended']({ sender: overlay.webContents });
  await until('the error in the bar', () => states.includes('error'), 10_000);
  return page.filter((p) => p.phase !== 'start' && p.phase !== 'text');
}

for (const appleOn of [false, true]) {
  const who = appleOn ? 'Apple Speech' : 'the service';
  test(`${who}: the written text stays when the last request fails`, async (t) => {
    const last = (await dictate(t, { appleOn })).at(-1);
    assert.equal(last.phase, 'final', `page got ${last.phase}`);
    assert.equal(last.text, 'first words and more');
    assert.equal(states.at(-1), 'error');
  });
  test(`${who}: nothing written yet, so the box is left as it was`, async (t) => {
    assert.equal((await dictate(t, { appleOn, written: false })).at(-1).phase, 'cancel');
  });
  test(`${who}: cancelled while finishing, then the request fails: nothing typed`, async (t) => {
    const got = await dictate(t, { appleOn, cancel: true });
    assert.deepEqual(got.filter((p) => p.phase === 'final'), []);
  });
}
