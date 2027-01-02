// install.sh with a stubbed pnpm that is too old for pnpm-workspace.yaml: it names the version and the fix, and stops
// before it builds or installs anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./install.sh', import.meta.url));

test('a pnpm too old for this checkout stops the setup with its version and what to do', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-pnpm-'));
  const bin = path.join(home, '.local/bin'); // first on install.sh's PATH
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  try {
    fs.mkdirSync(bin, { recursive: true });
    stub('uname', 'echo Darwin');
    // As pnpm 9 does: every command fails in a folder whose pnpm-workspace.yaml has no packages list.
    stub('pnpm', '[ ! -f pnpm-workspace.yaml ] || { echo " ERROR  packages field missing or empty"; exit 1; }\necho 9.15.9');
    const r = spawnSync('bash', [SCRIPT], { env: { PATH: process.env.PATH, HOME: home, TASKDESK_INSTALL_HERE: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /pnpm 9\.15\.9 does not work here\. Dreamshift needs pnpm 10\.5 or newer/);
    assert.doesNotMatch(r.stdout, /Building/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
