// The app's preferences (prefs.cjs): a prefs.json that does not read is kept aside and the next change does not save
// only itself over it; a save leaves the old file or the new one; a missing file is a first start.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPrefs } = require('./prefs.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-app-prefs-'));
const file = path.join(dir, 'prefs.json');
const broken = () => fs.readdirSync(dir).filter((f) => f.startsWith('prefs.json.broken-'));
test.beforeEach(() => {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true });
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const quiet = (fn) => {
  const orig = console.error;
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.error = orig;
  }
};

test('a readable prefs.json is read and changed one key at a time', () => {
  const p = createPrefs(file);
  p.set('lang', 'de');
  p.set('installLater', 'v1');
  assert.deepEqual(p.read(), { lang: 'de', installLater: 'v1' });
  assert.deepEqual(broken(), []);
});

test('a prefs.json that does not read is kept; the next change does not save only itself over it', () => {
  const p = createPrefs(file);
  p.set('lang', 'de');
  p.set('listedPermissions', { accessibility: ['x'] });
  const cut = fs.readFileSync(file, 'utf8').slice(0, 20);
  fs.writeFileSync(file, cut);
  quiet(() => p.set('installLater', 'v1'));
  assert.equal(broken().length, 1, 'the damaged file is kept beside the new one');
  assert.equal(fs.readFileSync(path.join(dir, broken()[0]), 'utf8'), cut);
  assert.deepEqual(p.read(), { installLater: 'v1' });
});

test('a prefs.json that holds no object is kept too', () => {
  fs.writeFileSync(file, '[1,2]');
  const p = createPrefs(file);
  assert.deepEqual(quiet(() => p.read()), {});
  assert.equal(broken().length, 1);
});

test('a save goes through a temp file and leaves none behind', () => {
  const p = createPrefs(file);
  p.set('lang', 'en');
  assert.deepEqual(fs.readdirSync(dir), ['prefs.json']);
});

test('no prefs.json is a first start: nothing is kept aside', () => {
  const p = createPrefs(file);
  assert.deepEqual(p.read(), {});
  assert.deepEqual(broken(), []);
});
