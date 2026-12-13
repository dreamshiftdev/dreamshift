// The app's own preferences (prefs.json in the app's data folder: language, the permissions already listed, install
// later, eject after install). A file that does not read (cut off, a hand edit, a disk error) must not be saved over
// with the one key that changes: it moves to `<file>.broken-<time>` and the preferences start empty. A missing file is a
// first start. A save goes through a temp file and a rename, so a stop in the middle leaves the old file.
// Tests: prefs.test.cjs.
const fs = require('node:fs');
const path = require('node:path');

function setAside(file, err) {
  try {
    const to = `${file}.broken-${Date.now()}`;
    fs.renameSync(file, to);
    console.error(`[prefs] ${path.basename(file)} does not read (${err.message}); kept as ${to}`);
  } catch {
    // could not move it: nothing more to do here
  }
}

function createPrefs(file) {
  function read() {
    let v;
    try {
      v = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') setAside(file, e);
      return {};
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    setAside(file, new Error('not an object'));
    return {};
  }
  function set(key, value) {
    const prefs = { ...read(), [key]: value };
    const tmp = `${file}.tmp-${process.pid}`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2));
      fs.renameSync(tmp, file);
    } catch (err) {
      console.log('[prefs] could not save:', err.message);
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // nothing to clean
      }
    }
  }
  return { read, set };
}

module.exports = { createPrefs };
