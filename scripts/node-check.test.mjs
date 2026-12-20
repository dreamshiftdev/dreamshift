// The Node check of the installers: the version alone is not enough. A distro's Node can be 22.18+ and still be built
// without TypeScript support (Ubuntu 26.04's 22.22.1: process.features.typescript is false), and Dreamshift runs its
// .ts files directly, so such a Node must count as unusable and the installer must install its own (#6059).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const read = (f) => fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');

/** The `node -e` expression a script runs for its Node check (the doctor's is inside double quotes, so its \" is undone). */
function nodeCheck(src) {
  const m = /node -e '((?:[^'\\]|\\.)*)'/.exec(src);
  assert.ok(m, 'the script checks Node with node -e');
  return m[1].replace(/\\"/g, '"');
}

/** What the check answers on this Node, with TypeScript support pretended on or off. */
function runs(expr, typescript) {
  const code = `Object.defineProperty(process.features, 'typescript', { value: ${typescript} });\n${expr}`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  return r.status;
}

for (const file of ['install-server.sh', 'doctor-server.sh']) {
  test(`${file}: Node is usable only when it can run .ts, not only when its version is new enough`, () => {
    const expr = nodeCheck(read(file));
    assert.equal(runs(expr, true), 0, 'this Node, able to run .ts, passes');
    assert.equal(runs(expr, false), 1, 'a Node of the same version without TypeScript support fails');
  });
}
