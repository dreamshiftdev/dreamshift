import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./install-claude.sh', import.meta.url));

for (const [platform, arch, npmTarget, group] of [
  ['Linux', 'x86_64', 'linux-x64', 'root'],
  ['Linux', 'aarch64', 'linux-arm64', 'root'],
  ['Darwin', 'x86_64', 'darwin-x64', 'wheel'],
  ['Darwin', 'arm64', 'darwin-arm64', 'wheel'],
]) {
  test(`install-claude.sh stages the SDK's ${npmTarget} binary, swaps the link atomically and prunes older hashes`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-claude-'));
    const write = (relative, contents, mode) => {
      const target = path.join(dir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents, { mode });
      return target;
    };
    try {
      const sdk = 'node_modules/@anthropic-ai/claude-agent-sdk';
      const native = `${sdk}/node_modules/@anthropic-ai/claude-agent-sdk-${npmTarget}`;
      write(`${sdk}/package.json`, JSON.stringify({ name: '@anthropic-ai/claude-agent-sdk' }));
      write(`${native}/package.json`, JSON.stringify({ name: `@anthropic-ai/claude-agent-sdk-${npmTarget}` }));
      write(`${native}/claude`, '#!/bin/sh\necho "2.1.12 (Claude Code)"\n', 0o755);

      write('bin/uname', `#!/bin/sh\ncase "$1" in -s) echo ${platform} ;; -m) echo ${arch} ;; *) exit 1 ;; esac\n`, 0o755);
      write(
        'bin/install',
        `#!/bin/sh\nif [ "$1" = -d ]; then\n  [ "$4" = -o ] && [ "$5" = root ] && [ "$6" = -g ] && [ "$7" = ${group} ] || exit 1\n  mkdir -p "$8"\nelse\n  [ "$3" = -o ] && [ "$4" = root ] && [ "$5" = -g ] && [ "$6" = ${group} ] || exit 1\n  cp "$7" "$8" && chmod "$2" "$8"\nfi\n`,
        0o755,
      );
      write(
        'bin/stat',
        `#!/bin/sh\nif [ "${platform}" = Darwin ]; then [ "$1" = -f ] && [ "$2" = %u ] || exit 1; else [ "$1" = -c ] && [ "$2" = %u ] || exit 1; fi\necho 0\n`,
        0o755,
      );

      const destination = path.join(dir, 'bin-out/claude');
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const libDir = path.join(dir, 'installed');
      const env = {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        CLAUDE_DEST: destination,
        CLAUDE_LIB: libDir,
      };
      const run = () => spawnSync('/bin/bash', [script, dir], { env, encoding: 'utf8' });

      const first = run();
      assert.equal(first.status, 0, first.stderr);
      assert.equal(first.stdout.trim(), 'Claude Code 2.1.12 (Claude Code) installed');
      const firstTarget = fs.readlinkSync(destination);
      assert.equal(path.dirname(path.dirname(firstTarget)), libDir);

      // Running again with the same binary is a no-op.
      const same = run();
      assert.equal(same.status, 0, same.stderr);
      assert.equal(same.stdout.trim(), 'Claude Code 2.1.12 (Claude Code)');
      assert.equal(fs.readlinkSync(destination), firstTarget);

      // Updating the binary moves the link to the new content hash and removes the old hash directory.
      write(`${native}/claude`, '#!/bin/sh\necho "2.1.13 (Claude Code)"\n', 0o755);
      const updated = run();
      assert.equal(updated.status, 0, updated.stderr);
      assert.equal(updated.stdout.trim(), 'Claude Code 2.1.13 (Claude Code) installed');
      const secondTarget = fs.readlinkSync(destination);
      assert.notEqual(secondTarget, firstTarget);
      assert.equal(fs.existsSync(path.dirname(firstTarget)), false);
      assert.deepEqual(fs.readdirSync(libDir), [path.basename(path.dirname(secondTarget))]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('install-claude.sh falls back to .pnpm layout and ignores -musl packages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-claude-pnpm-'));
  const write = (relative, contents, mode) => {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents, { mode });
    return target;
  };
  try {
    write('node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-x64-musl@0.3.347/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude', '#!/bin/sh\necho "musl"\n', 0o755);
    write('node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-x64@0.3.347/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude', '#!/bin/sh\necho "2.1.12 (glibc)"\n', 0o755);
    write('bin/uname', '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; *) exit 1 ;; esac\n', 0o755);
    write('bin/install', '#!/bin/sh\nif [ "$1" = -d ]; then mkdir -p "$8"; else cp "$7" "$8" && chmod "$2" "$8"; fi\n', 0o755);
    write('bin/stat', '#!/bin/sh\necho 0\n', 0o755);

    const destination = path.join(dir, 'claude');
    const res = spawnSync('/bin/bash', [script, dir], {
      env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, CLAUDE_DEST: destination, CLAUDE_LIB: path.join(dir, 'lib') },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), 'Claude Code 2.1.12 (glibc) installed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
