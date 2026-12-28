#!/usr/bin/env node
// Name check for plain JavaScript (part of `pnpm typecheck`): runs tsc's checker over the JS projects
// electron/tsconfig.json and kit/tsconfig.json and fails on the errors a JS file can really break on at run time,
// a name or an imported member that does not exist (a function renamed in one place and still called by its old
// name). Type mismatches in untyped JS are left out: they are tsc guessing, not bugs.
//
// The JS is checked as Node runs it. kit/ has hand-written `.d.mts`/`.d.cts` files next to some modules that
// describe only what the service imports, and tsc reads those instead of the module itself. So a project folder
// with declaration files is checked in a temporary copy without them; everything next to it (server/,
// node_modules/) is linked in, so imports outside the folder resolve as before.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSC = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
const DECLARATION = /\.d\.[mc]?ts$/;

// Cannot find name (2304, 2552 with a suggestion, 2582-2584 with a lib hint), used before its declaration
// (2448, 2449), declared twice (2300, 2451), shorthand property with no value (18004), no such exported member
// (2305, 2724), no default export (1192, 2613, 2614).
export const NAME_ERRORS = new Set([2304, 2552, 2582, 2583, 2584, 2448, 2449, 2300, 2451, 18004, 2305, 2724, 1192, 2613, 2614]);

// The name errors of tsc's output in files of the folder `dir` (tsc also reports on files it follows imports into).
export function nameErrors(output, dir) {
  return output.split('\n').filter((line) => {
    const code = /\): error TS(\d+):/.exec(line)?.[1];
    return code !== undefined && NAME_ERRORS.has(Number(code)) && line.startsWith(`${dir}/`);
  });
}

function hasDeclarations(dir) {
  return fs.readdirSync(dir, { recursive: true }).some((f) => DECLARATION.test(String(f)) && !String(f).split(path.sep).includes('node_modules'));
}

// A copy of `parent` where `dir` comes without declaration files and every other entry is a link.
function mirror(parent, dir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js-names-'));
  for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
    const from = path.join(parent, entry.name);
    const to = path.join(tmp, entry.name);
    if (entry.name === dir) fs.cpSync(from, to, { recursive: true, filter: (f) => !DECLARATION.test(f) });
    else if (entry.isDirectory()) fs.symlinkSync(from, to, 'junction');
    else fs.copyFileSync(from, to);
  }
  return tmp;
}

export function check(project) {
  const config = path.resolve(ROOT, project);
  const parent = path.dirname(path.dirname(config));
  const dir = path.basename(path.dirname(config));
  const cwd = hasDeclarations(path.dirname(config)) ? mirror(parent, dir) : parent;
  try {
    const run = spawnSync(TSC, ['-p', path.join(dir, path.basename(config)), '--pretty', 'false'], { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
    if (run.error) throw run.error;
    return nameErrors(`${run.stdout}\n${run.stderr}`, dir);
  } finally {
    if (cwd !== parent) fs.rmSync(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const projects = process.argv.slice(2);
  let bad = 0;
  for (const project of projects.length ? projects : ['electron/tsconfig.json', 'kit/tsconfig.json']) {
    const found = check(project);
    for (const line of found) console.error(line);
    bad += found.length;
  }
  if (bad) {
    console.error(`js-names: ${bad} undefined name${bad === 1 ? '' : 's'}`);
    process.exit(1);
  }
}
