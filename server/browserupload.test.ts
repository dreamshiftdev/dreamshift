// A live-view upload named ".." or "." must stay inside the private per-upload temp folder. Before the fix,
// path.join(dir, "..") resolved to the uploads root and the 2-hour cleanup deleted path.dirname(live path):
// DATA_DIR/browser, wiping every profile's cookies and all browser state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-browserupload-'));
process.env.TASKDESK_DATA = path.join(TMP, 'data');
const DATA = path.join(TMP, 'data');
const BROWSER = path.join(DATA, 'browser');
fs.mkdirSync(path.join(BROWSER, 'uploads'), { recursive: true });
fs.mkdirSync(path.join(BROWSER, 'profiles'), { recursive: true });
fs.writeFileSync(path.join(BROWSER, 'profiles', 'keep-me'), 'profile state');

const { LiveView } = await import('./browser.ts');

test('a live-view upload named .. or . cleans only its own temp folder, never the browser data directory', () => {
  const view = new LiveView('default', () => null) as any;
  const v: any = {};
  for (const name of ['..', '.']) {
    const id = name === '..' ? 'f-dotdot' : 'f-dot';
    const timers: (() => void)[] = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
      if (ms === 2 * 60 * 60 * 1000) {
        timers.push(() => fn(...args));
        return { unref() {} } as any;
      }
      return realSetTimeout(fn, ms, ...args);
    }) as typeof setTimeout;
    try {
      // The bad path makes the append fail (EISDIR); the cleanup timer was already scheduled before that.
      try {
        view.uploadChunk(v, { id, name, data: Buffer.from('hello').toString('base64') });
      } catch {
        // expected on the broken path; on the fixed one the upload succeeds
      }
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.equal(timers.length, 1, 'the upload scheduled its cleanup');
    for (const run of timers) run();
    assert.equal(fs.existsSync(BROWSER), true, `upload named ${JSON.stringify(name)} kept DATA_DIR/browser`);
    assert.equal(fs.readFileSync(path.join(BROWSER, 'profiles', 'keep-me'), 'utf8'), 'profile state');
    assert.equal(fs.existsSync(path.join(BROWSER, 'uploads')), true, 'the uploads root stays');
    const stored = v.uploads.get(id)?.path as string;
    assert.equal(path.dirname(path.dirname(stored)), path.join(BROWSER, 'uploads'), `upload ${JSON.stringify(name)} stayed in its own temp folder: ${stored}`);
  }
});
