// tasks.json that does not read is kept as tasks.json.broken-<ts> (setAside), never saved over by the next save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A file URL (not a Windows path): the child imports it as an ES module.
const STORE = new URL('./store.ts', import.meta.url).href;

function runStore(dataDir: string, code: string) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, TASKDESK_DATA: dataDir, TASKDESK_MOBILE: '0' },
    encoding: 'utf8',
  });
}

test('a corrupt task-commands.json keeps the refs, and a restored file brings the lists back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-commands-'));
  try {
    const made = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(dir)}, model: 'm' });
       store.updateTask(t.id, { commands: [{ name: 'review', description: 'Review a PR' }] });
       store.flushTasks();
       console.log(JSON.stringify({ id: t.id }));`,
    );
    assert.equal(made.status, 0, made.stderr);
    const commandsFile = path.join(dir, 'task-commands.json');
    const goodCommands = fs.readFileSync(commandsFile, 'utf8');
    assert.match(goodCommands, /review/);
    fs.writeFileSync(commandsFile, '{"bad":');
    const after = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.listTasks()[0];
       store.updateTask(t.id, { title: 'renamed' });
       console.log(JSON.stringify({ flushed: store.flushTasks(), ref: t.commandsRef ?? null, commands: t.commands ?? null }));`,
    );
    assert.equal(after.status, 0, after.stderr);
    const kept = JSON.parse(after.stdout.trim()) as { flushed: boolean; ref: string | null; commands: unknown };
    assert.equal(kept.flushed, true);
    assert.equal(typeof kept.ref, 'string');
    assert.equal(kept.commands, null);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')) as { commandsRef?: string }[];
    assert.equal(typeof saved[0].commandsRef, 'string', 'tasks.json still names the list');
    assert.equal('commands' in saved[0], false);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('task-commands.json.broken-'));
    assert.equal(backups.length, 1, `expected one .broken backup, found: ${fs.readdirSync(dir)}`);
    // The person puts a good file back (from a backup, or a fixed copy): the refs still name its lists.
    fs.writeFileSync(commandsFile, goodCommands);
    const back = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       console.log(JSON.stringify(store.listTasks()[0].commands));`,
    );
    assert.equal(back.status, 0, back.stderr);
    assert.deepEqual(JSON.parse(back.stdout.trim()), [{ name: 'review', description: 'Review a PR' }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt tasks.json is preserved as tasks.json.broken-* before any subsequent write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const corrupt = '[{"id":"11111111","title":"Important task"';
    fs.writeFileSync(path.join(dir, 'tasks.json'), corrupt);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const before = store.listTasks().length;
       store.createTask({ prompt: 'new', cwd: ${JSON.stringify(dir)}, model: 'm' });
       store.flushTasks();
       console.log(JSON.stringify({ before, after: store.listTasks().length }));`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { before: 0, after: 1 });
    assert.match(r.stderr, /tasks\.json\.broken-/);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('tasks.json.broken-'));
    assert.equal(backups.length, 1, `expected one .broken backup, found: ${fs.readdirSync(dir)}`);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), corrupt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
