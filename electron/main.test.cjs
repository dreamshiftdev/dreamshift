// IPC handlers in main.cjs guard who may call them with sender checks. A guard name that is not defined (eg. the old
// `fromTaskdesk` left after the rename to Dreamshift) makes every handler that uses it throw ReferenceError before it
// can do anything, breaking the feature. Every `if (!guard(...))` in main.cjs must name a function defined there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');

test('every sender guard called by main.cjs is defined there', () => {
  const declared = new Set();
  for (const m of SRC.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) declared.add(m[1]);
  for (const m of SRC.matchAll(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm)) declared.add(m[1]);
  const guards = new Set([...SRC.matchAll(/\bif\s*\(\s*!?\s*(from[A-Z][A-Za-z0-9_$]*)\s*\(/g)].map((m) => m[1]));
  assert.ok(guards.size > 0, 'found the sender guards');
  for (const name of guards) assert.ok(declared.has(name), `${name} is called as an IPC sender guard but is not defined in electron/main.cjs`);
});

test('the loopback OAuth IPC handlers use a defined guard (fromOurPage)', () => {
  const start = SRC.indexOf("ipcMain.handle('loopback-oauth:start'");
  const end = SRC.indexOf("// The drag helper next to System Settings", start);
  assert.ok(start > 0 && end > start, 'found the loopback-oauth handlers');
  const block = SRC.slice(start, end);
  assert.equal(block.includes('fromTaskdesk'), false, 'no stale fromTaskdesk guard');
  assert.ok((block.match(/if \(!fromOurPage\(e\)\) throw new Error\('not allowed'\);/g) ?? []).length >= 4, 'each loopback handler checks fromOurPage(e)');
});
