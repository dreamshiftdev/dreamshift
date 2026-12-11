import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Task } from './store.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-devservers-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { devScript, devUnit, devUrl, parseLaunch, readLaunch, safeRel, shq, startDevServer, stopDevServer } = await import('./devservers.ts');

test('parseLaunch reads the configurations', () => {
  const r = parseLaunch(JSON.stringify({
    version: '0.0.1',
    configurations: [
      { name: 'web', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], port: 5774, env: { NODE_ENV: 'development' } },
      { name: 'api', runtimeExecutable: 'python3', runtimeArgs: ['-m', 'http.server', '5775'], port: 5775, cwd: 'api', autoPort: true, url: 'https://host.example.com:5775' },
    ],
  }));
  assert.deepEqual(r.errors, []);
  assert.equal(r.configs.length, 2);
  assert.deepEqual(r.configs[0], { name: 'web', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], port: 5774, env: { NODE_ENV: 'development' }, autoPort: false });
  assert.equal(r.configs[1].cwd, 'api');
  assert.equal(r.configs[1].autoPort, true);
});

test('parseLaunch skips bad entries with a reason', () => {
  const r = parseLaunch(JSON.stringify({
    configurations: [
      { name: 'a' },
      { name: 'b', runtimeExecutable: 'x', port: 80 },
      { name: 'c', runtimeExecutable: 'x', cwd: '../up' },
      { name: 'd', runtimeExecutable: 'x', env: { 'BAD-KEY': '1' } },
      { name: 'e', runtimeExecutable: 'x', runtimeArgs: [1] },
      { name: 'ok', runtimeExecutable: 'x' },
      { name: 'ok', runtimeExecutable: 'y' },
    ],
  }));
  assert.deepEqual(r.configs.map((c) => c.name), ['ok']);
  assert.equal(r.errors.length, 6);
  assert.match(parseLaunch('{').errors[0], /not valid JSON/);
  assert.match(parseLaunch('{}').errors[0], /no "configurations"/);
});

test('safeRel keeps a folder inside the project', () => {
  assert.ok(safeRel('web/app'));
  assert.ok(safeRel('.'));
  for (const p of ['/etc', '~/x', '../x', 'a/../../b']) assert.equal(safeRel(p), false, p);
});

test('devScript quotes every word and sets PORT', () => {
  const [c] = parseLaunch(JSON.stringify({ configurations: [{ name: 'w', runtimeExecutable: 'npm', runtimeArgs: ['run', "it's; rm -rf /"], port: 5774, cwd: 'web dir', env: { A: '$(whoami)' } }] })).configs;
  const s = devScript(c, 5774, { expose: 'sudo expose-port <port>' });
  assert.match(s, /^cd -- 'web dir' \|\| exit 1$/m);
  assert.match(s, /^export A='\$\(whoami\)'$/m);
  assert.match(s, /^export PORT=5774$/m);
  assert.match(s, /\( sudo expose-port 5774 \) >\/dev\/null 2>&1 <\/dev\/null \|\| true/);
  assert.match(s, /^exec 'npm' 'run' 'it'\\''s; rm -rf \/'$/m);
  // bash reads it back as the same words
  const out = execFileSync('/bin/bash', ['-c', `${shq('printf')} '%s\\n' ${["it's; rm -rf /", '$(x)'].map(shq).join(' ')}`]).toString();
  assert.equal(out, "it's; rm -rf /\n$(x)\n");
});

test('devScript moves the port in the arguments with autoPort', () => {
  const [c] = parseLaunch(JSON.stringify({ configurations: [{ name: 'w', runtimeExecutable: 'python3', runtimeArgs: ['-m', 'http.server', '5700'], port: 5700, autoPort: true }] })).configs;
  assert.match(devScript(c, 5701), /exec 'python3' '-m' 'http.server' '5701'$/);
  assert.doesNotMatch(devScript(c, 5701), /expose/);
});

test('devUnit is a valid, stable unit name per task and server', () => {
  const u = devUnit('task-1', 'web');
  assert.match(u, /^td-dev-[a-f0-9]{16}$/);
  assert.equal(u, devUnit('task-1', 'web'));
  assert.notEqual(u, devUnit('task-1', 'api'));
  assert.notEqual(u, devUnit('task-2', 'web'));
});

test('devUrl: the config url, else the tailnet name, else localhost', () => {
  const [c] = parseLaunch(JSON.stringify({ configurations: [{ name: 'w', runtimeExecutable: 'x', port: 5774 }] })).configs;
  assert.equal(devUrl(c, 5774, 'host.tailXXXX.ts.net'), 'https://host.tailXXXX.ts.net:5774');
  assert.equal(devUrl(c, 5774, null), 'http://localhost:5774');
  assert.equal(devUrl({ ...c, url: 'http://app.example.com:5774/x' }, 5775, null), 'http://app.example.com:5775/x');
  assert.equal(devUrl({ ...c, port: undefined }, undefined, null), null);
});

test('readLaunch prefers .taskdesk/launch.json and falls back to .claude/launch.json', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-launch-'));
  try {
    const task = { id: 't1', cwd: tmp, place: undefined } as Parameters<typeof readLaunch>[0];
    assert.equal(await readLaunch(task), null);
    fs.mkdirSync(path.join(tmp, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.claude', 'launch.json'), JSON.stringify({ configurations: [{ name: 'legacy', runtimeExecutable: 'node', port: 5780 }] }));
    const fb = await readLaunch(task);
    assert.deepEqual(fb?.configs.map((c) => c.name), ['legacy']);
    fs.mkdirSync(path.join(tmp, '.taskdesk'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.taskdesk', 'launch.json'), JSON.stringify({ configurations: [{ name: 'primary', runtimeExecutable: 'node', port: 5781 }] }));
    const prim = await readLaunch(task);
    assert.deepEqual(prim?.configs.map((c) => c.name), ['primary']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('devShare: on the Taskdesk network a dev server gets one share link (the same across restarts) with its tailnet address', async () => {
  const { devShare } = await import('./devservers.ts');
  const { getShare, deleteShare, listShares } = await import('./meshshare.ts');
  const mesh = { TASKDESK_MESH_CONTROL: 'https://mesh.example.com', TASKDESK_MESH_NAME: 'taskdesk.mesh.internal' } as NodeJS.ProcessEnv;
  const task = { id: 'devshare-test', owner: undefined };
  assert.equal(devShare(task, 'web', 5199, null, { create: true, env: {} }), null, 'no Taskdesk network: no share');
  assert.equal(devShare(task, 'web', undefined, null, { create: true, env: mesh }), null, 'no port: no share');
  const a = devShare(task, 'web', 5199, 'box.tailxxxx.ts.net', { create: true, env: mesh });
  assert.match(a ?? '', /^taskdesk:\/\/netshare\/[a-f0-9]{16}$/);
  const b = devShare(task, 'web', 5199, 'box.tailxxxx.ts.net', { create: true, env: mesh });
  assert.equal(b, a, 'a restart keeps the link');
  assert.equal(devShare(task, 'web', 5199, null, { env: mesh }), a, 'the list finds it without making one');
  const id = a!.split('/').pop()!;
  assert.equal(getShare(id)?.tailnet, 'https://box.tailxxxx.ts.net:5199');
  for (const s of listShares(null, false)) if (s.task === task.id) deleteShare(s.id, null, false, true);
});

test('agent texts: the Taskdesk network gets share links, a tailnet server the tailnet', async () => {
  const { pagesByUrl, serverPagesNote } = await import('./prompts.ts');
  const mesh = { TASKDESK_MESH_CONTROL: 'https://mesh.example.com', TASKDESK_MESH_NAME: 'taskdesk.mesh.internal' } as NodeJS.ProcessEnv;
  assert.match(serverPagesNote(mesh), /share_port/);
  assert.doesNotMatch(serverPagesNote(mesh), /tailscale serve/);
  assert.match(pagesByUrl('Alex', mesh), /taskdesk:\/\/netshare/);
  assert.match(serverPagesNote({}), /tailscale serve/);
  assert.match(pagesByUrl('Alex', {}), /ts\.net/);
});

test('a start that cannot spawn fails the call and records nothing, never ends the service', async () => {
  // Restart stops the server from before first; while it stops, its folder goes away (a removed worktree, another
  // checkout). The new process then cannot start in that folder.
  const root = fs.mkdtempSync(path.join(dir, 'project-'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'launch.json'), JSON.stringify({ configurations: [{ name: 'web', runtimeExecutable: 'sleep', runtimeArgs: ['30'] }] }));
  const task = { id: 'task-folder-gone', cwd: root, owner: null } as unknown as Task;
  const old = spawn('/bin/bash', ['-c', 'trap \'rm -rf -- "$0"; exit 0\' TERM; while :; do sleep 0.05; done', root], { detached: true, stdio: 'ignore' });
  await new Promise((r) => old.once('spawn', r));
  const registry = path.join(process.env.TASKDESK_DATA!, 'devservers.json');
  fs.writeFileSync(registry, JSON.stringify([{ taskId: task.id, name: 'web', unit: devUnit(task.id, 'web'), pid: old.pid, url: null, root, startedAt: Date.now() }]));
  try {
    const r = await startDevServer(task, 'web', 1000);
    assert.equal(fs.existsSync(root), false, 'the folder went away while the old server stopped');
    assert.equal(r.ok, false);
    assert.equal(r.error, 'The server could not be started.');
    assert.match(r.log ?? '', /ENOENT/);
    assert.deepEqual(JSON.parse(fs.readFileSync(registry, 'utf8')), [], 'nothing is recorded as running');
  } finally {
    try {
      process.kill(-old.pid!, 'SIGKILL');
    } catch {
      // gone already
    }
  }
});

test('a start runs the server in its folder and records it until it is stopped', async () => {
  const root = fs.mkdtempSync(path.join(dir, 'project-'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'launch.json'), JSON.stringify({ configurations: [{ name: 'web', runtimeExecutable: 'sleep', runtimeArgs: ['30'] }] }));
  const task = { id: 'task-runs', cwd: root, owner: null } as unknown as Task;
  const registry = path.join(process.env.TASKDESK_DATA!, 'devservers.json');
  const r = await startDevServer(task, 'web', 1000);
  assert.equal(r.ok, true);
  const [e] = JSON.parse(fs.readFileSync(registry, 'utf8')).filter((x: { taskId: string }) => x.taskId === task.id);
  assert.ok(e?.pid, 'recorded with its process');
  assert.doesNotThrow(() => process.kill(e.pid, 0), 'and that process runs');
  await stopDevServer(task, 'web');
  assert.deepEqual(JSON.parse(fs.readFileSync(registry, 'utf8')).filter((x: { taskId: string }) => x.taskId === task.id), []);
  assert.throws(() => process.kill(e.pid, 0), 'stopped');
});
