// The local MCP servers of the person's enabled Claude Code plugins reach a Taskdesk session in a folder, as they reach
// plain `claude` there. A session here runs with strictMcpConfig (runner.ts), and Claude Code then connects no plugin
// server itself, so the list Taskdesk passes (allServers in mcp.ts) is all the session gets. Claude Code's policy for
// MCP servers (deniedMcpServers, allowedMcpServers, an organization's managed settings) keeps them out as it would.
import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mcpplug-'));
process.env.HOME = home;
// Taskdesk's data (the folder rules a test saves) in this home too, never an inherited instance's.
process.env.TASKDESK_DATA = path.join(home, 'taskdesk');
delete process.env.CLAUDE_CONFIG_DIR;
const config = path.join(home, '.claude');
const proj = path.join(home, 'Source', 'app');
const sub = path.join(proj, 'sub');
const other = path.join(home, 'Source', 'other');
for (const d of [path.join(proj, '.claude'), sub, other, path.join(config, 'plugins')]) fs.mkdirSync(d, { recursive: true });
const claudeJson = (j: object = {}) => fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.example/mcp' } }, ...j }));
const userSettings = path.join(config, 'settings.json');
const shared = path.join(proj, '.claude', 'settings.json');
const local = path.join(proj, '.claude', 'settings.local.json');
const remoteSettings = path.join(config, 'remote-settings.json');
// An organization's managed settings: a stand-in for /Library/Application Support/ClaudeCode or /etc/claude-code.
const managed = path.join(home, 'managed-settings');
const write = (f: string, v: object) => fs.writeFileSync(f, JSON.stringify(v));

// Installed plugins as Claude Code keeps them: the files in the plugin's folder and plugins/installed_plugins.json.
function plugin(id: string, files: Record<string, object | string>): string {
  const [name, market] = id.split('@');
  const root = path.join(config, 'plugins', 'cache', market, name, '1.0.0');
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}
const installed = (plugins: Record<string, unknown>) => write(path.join(config, 'plugins', 'installed_plugins.json'), { version: 2, plugins });

// playwright: a stdio server in the plugin's .mcp.json. video: a stdio server in the file plugin.json names, written
// without the mcpServers wrapper. figma: an http server inline in plugin.json.
const pwArgs = ['@playwright/mcp@0.0.40', '--config', '${CLAUDE_PLUGIN_ROOT}/pw.json'];
const playwright = plugin('playwright@claude-plugins-official', {
  '.claude-plugin/plugin.json': { name: 'playwright' },
  '.mcp.json': { mcpServers: { playwright: { command: 'npx', args: pwArgs } } },
});
const pwFilled = ['npx', '@playwright/mcp@0.0.40', '--config', `${playwright}/pw.json`];
const figma = plugin('figma@claude-plugins-official', {
  '.claude-plugin/plugin.json': { name: 'figma', mcpServers: { figma: { type: 'http', url: 'https://mcp.figma.example/mcp' } } },
});
const video = plugin('video@example-market', {
  '.claude-plugin/plugin.json': { name: 'video', mcpServers: './servers.json' },
  'servers.json': { vision: { type: 'stdio', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js', '--cache', '${CLAUDE_PLUGIN_DATA}'], _meta: { 'example/ui': true } } },
});
const user = (root: string) => [{ scope: 'user', installPath: root, version: '1.0.0' }];
const allInstalled = { 'playwright@claude-plugins-official': user(playwright), 'figma@claude-plugins-official': user(figma), 'video@example-market': user(video) };
const allOn = { 'playwright@claude-plugins-official': true, 'figma@claude-plugins-official': true, 'video@example-market': true };
const pw = 'plugin_playwright_playwright';
const vision = 'plugin_video_vision';

const mcp = await import('./mcp.ts');
mcp.setManagedPathsForTest([managed]);
const names = (cwd = proj) => Object.keys(mcp.allServers(cwd)).sort();
type Cfg = { command?: string; args?: string[]; env?: Record<string, string>; url?: string };
const servers = (cwd = proj) => mcp.allServers(cwd) as Record<string, Cfg>;

function reset() {
  for (const f of [userSettings, shared, local, remoteSettings, managed, path.join(proj, '.git'), path.join(sub, '.claude')]) fs.rmSync(f, { recursive: true, force: true });
  claudeJson();
  installed(allInstalled);
}
reset();
afterEach(reset);
after(() => fs.rmSync(home, { recursive: true, force: true }));

/** Runs fn with a git on the PATH that cannot run, as Apple's shim on a Mac without the Command Line Tools (exit 127). */
function brokenGit<T>(fn: () => T): T {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
  const PATH = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${PATH}`;
  try {
    return fn();
  } finally {
    process.env.PATH = PATH;
  }
}

test('the local servers of the enabled plugins are in the session, by the names Claude Code gives their tools', () => {
  write(userSettings, { enabledPlugins: allOn });
  assert.deepEqual(names(), ['notion', pw, vision]);
  const all = servers();
  // The plugin's paths filled in, and passed to the server's environment as Claude Code passes them.
  assert.deepEqual(all[pw].args, pwFilled.slice(1));
  const data = path.join(config, 'plugins', 'data', 'video-example-market');
  assert.deepEqual(all[vision].args, [`${video}/server.js`, '--cache', data]);
  assert.deepEqual(all[vision].env, { CLAUDE_PLUGIN_ROOT: video, CLAUDE_PLUGIN_DATA: data, CLAUDE_PROJECT_DIR: proj });
  // Only what a local server's config has; the plugin's own extra keys stay in its file.
  assert.deepEqual(Object.keys(all[vision]).sort(), ['args', 'command', 'env']);
});

test('a remote (http) plugin server stays out: its sign-in is kept under the name Claude Code gives it', () => {
  write(userSettings, { enabledPlugins: { 'figma@claude-plugins-official': true } });
  assert.deepEqual(names(), ['notion']);
});

test('with another Claude Code config folder (CLAUDE_CONFIG_DIR), no plugin server is added', () => {
  write(userSettings, { enabledPlugins: allOn });
  process.env.CLAUDE_CONFIG_DIR = path.join(home, 'profile');
  try {
    assert.deepEqual(names(), ['notion']);
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR;
  }
});

test('a plugin that is installed but not turned on, or turned off in this folder, brings no server', () => {
  assert.deepEqual(names(), ['notion']);
  write(userSettings, { enabledPlugins: { ...allOn, 'playwright@claude-plugins-official': false } });
  write(local, { enabledPlugins: { 'video@example-market': false } });
  assert.deepEqual(names(), ['notion']);
  assert.deepEqual(names(other), ['notion', vision]);
});

test('only true turns a plugin on: a list of versions in a later settings file leaves it off', () => {
  write(userSettings, { enabledPlugins: allOn });
  write(local, { enabledPlugins: { 'video@example-market': ['1.0.0'] } });
  assert.deepEqual(names(), ['notion', pw]);
});

test('a checked-in .claude/settings.json turns a plugin on only in a folder the person trusted', () => {
  write(shared, { enabledPlugins: { 'video@example-market': true } });
  assert.deepEqual(names(), ['notion']);
  claudeJson({ projects: { [proj]: { hasTrustDialogAccepted: true } } });
  assert.deepEqual(names(), ['notion', vision]);
});

test('a .claude/settings.local.json turns a plugin on only when git can say it does not track it', () => {
  write(local, { enabledPlugins: { 'video@example-market': true } });
  // Outside a repository it is the person's own file.
  assert.deepEqual(names(), ['notion', vision]);
  // In a repository where git cannot run, it does not count.
  fs.mkdirSync(path.join(proj, '.git'));
  assert.deepEqual(brokenGit(() => names()), ['notion']);
});

test('a folder reached through a link into a repository counts as in that repository', () => {
  fs.mkdirSync(path.join(proj, '.git'));
  fs.mkdirSync(path.join(sub, '.claude'));
  write(path.join(sub, '.claude', 'settings.local.json'), { enabledPlugins: { 'video@example-market': true } });
  const link = path.join(home, 'link');
  fs.symlinkSync(sub, link);
  try {
    assert.deepEqual(brokenGit(() => names(link)), ['notion']);
  } finally {
    fs.rmSync(link);
  }
});

test('through a link into a repository subfolder, the settings above it in that repository still turn plugins off', () => {
  write(userSettings, { enabledPlugins: allOn });
  write(local, { enabledPlugins: { 'video@example-market': false } });
  write(shared, { deniedMcpServers: [{ serverName: 'plugin:playwright:playwright' }] });
  const link = path.join(home, 'link');
  fs.symlinkSync(sub, link);
  try {
    assert.deepEqual(names(link), ['notion']);
  } finally {
    fs.rmSync(link);
  }
});

test('a task in the home folder gets the plugins of the user settings: ~/.claude/settings.json is read once, as the user file', () => {
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: vision }] });
  assert.deepEqual(names(home), ['notion', vision]);
  write(userSettings, { enabledPlugins: allOn });
  assert.deepEqual(names(home), ['notion', pw, vision]);
});

test('settings files above the folder may turn a plugin off or deny its server, never turn one on', () => {
  write(userSettings, { enabledPlugins: allOn });
  assert.deepEqual(names(sub), ['notion', pw, vision]);
  write(local, { enabledPlugins: { 'video@example-market': false } });
  assert.deepEqual(names(sub), ['notion', pw]);
  write(local, {});
  write(shared, { deniedMcpServers: [{ serverName: 'plugin:playwright:playwright' }] });
  assert.deepEqual(names(sub), ['notion', vision]);
  write(userSettings, {});
  write(shared, {});
  write(local, { enabledPlugins: allOn });
  assert.deepEqual(names(sub), ['notion']);
});

test('deniedMcpServers keeps a plugin server out by either name or by its command, as written or filled in', () => {
  write(userSettings, { enabledPlugins: allOn, deniedMcpServers: [{ serverName: 'plugin:video:vision' }] });
  assert.deepEqual(names(), ['notion', pw]);
  write(userSettings, { enabledPlugins: allOn, deniedMcpServers: [{ serverName: vision }] });
  assert.deepEqual(names(), ['notion', pw]);
  write(local, { deniedMcpServers: [{ serverCommand: ['npx', ...pwArgs] }] });
  assert.deepEqual(names(), ['notion']);
  write(local, { deniedMcpServers: [{ serverCommand: pwFilled }] });
  assert.deepEqual(names(), ['notion']);
});

test('a deny list or a settings file Taskdesk cannot read means no plugin server; a byte order mark is fine', () => {
  write(userSettings, { enabledPlugins: allOn });
  // As Claude Code reads it: a leading byte order mark is skipped, so this denial counts.
  fs.writeFileSync(local, `\uFEFF${JSON.stringify({ deniedMcpServers: [{ serverName: 'plugin:video:vision' }] })}`);
  assert.deepEqual(names(), ['notion', pw]);
  for (const bad of [{ deniedMcpServers: [{ serverName: 'a', serverUrl: 'https://b.example/*' }] }, { deniedMcpServers: [{ serverName: ' plugin:video:vision' }] }, { deniedMcpServers: 'plugin:video:vision' }]) {
    write(local, bad);
    assert.deepEqual(names(), ['notion'], JSON.stringify(bad));
  }
  fs.writeFileSync(local, '{"deniedMcpServers": [');
  assert.deepEqual(names(), ['notion']);
  fs.rmSync(local);
  fs.mkdirSync(local);
  assert.deepEqual(names(), ['notion']);
});

test('allowedMcpServers admits a plugin server by the name its session gets, or by its command when the list has commands', () => {
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: vision }] });
  assert.deepEqual(names(), ['notion', vision]);
  // Claude Code refuses an allowed name with colons, so the plugin's own name admits nothing.
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: 'plugin:video:vision' }] });
  assert.deepEqual(names(), ['notion']);
  // With command entries a name is not enough, and the command must be admitted as written and filled in.
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: vision }, { serverCommand: pwFilled }] });
  assert.deepEqual(names(), ['notion']);
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: vision }, { serverCommand: pwFilled }, { serverCommand: ['npx', ...pwArgs] }] });
  assert.deepEqual(names(), ['notion', pw]);
  // A denial wins over the allowlist.
  write(local, { deniedMcpServers: [{ serverName: 'plugin:playwright:playwright' }] });
  assert.deepEqual(names(), ['notion']);
});

test('an allowlist in an untrusted checked-in .claude/settings.json limits plugin servers but admits none', () => {
  write(userSettings, { enabledPlugins: allOn });
  write(shared, { allowedMcpServers: [{ serverName: vision }] });
  assert.deepEqual(names(), ['notion']);
  claudeJson({ projects: { [proj]: { hasTrustDialogAccepted: true } } });
  assert.deepEqual(names(), ['notion', vision]);
});

test('command entries in an untrusted allowlist still make the command count: a name the user allows is not enough then', () => {
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverName: vision }] });
  write(shared, { allowedMcpServers: [{ serverCommand: ['some-other-mcp'] }] });
  assert.deepEqual(names(), ['notion']);
  // A command the user's own file admits still counts.
  write(userSettings, { enabledPlugins: allOn, allowedMcpServers: [{ serverCommand: ['npx', ...pwArgs] }, { serverCommand: pwFilled }] });
  assert.deepEqual(names(), ['notion', pw]);
});

test('where an organization manages Claude Code, no plugin server is added', () => {
  write(userSettings, { enabledPlugins: allOn });
  // What Claude Code caches for an account without server-managed settings.
  write(remoteSettings, {});
  assert.deepEqual(names(), ['notion', pw, vision]);
  write(remoteSettings, { allowedMcpServers: [] });
  assert.deepEqual(names(), ['notion']);
  fs.writeFileSync(remoteSettings, '{');
  assert.deepEqual(names(), ['notion']);
  fs.rmSync(remoteSettings);
  fs.mkdirSync(managed);
  assert.deepEqual(names(), ['notion']);
});

test('a plugin installed for one project brings its server in that folder only, not in its subfolders', () => {
  installed({ ...allInstalled, 'video@example-market': [{ scope: 'project', projectPath: proj, installPath: video, version: '1.0.0' }] });
  write(userSettings, { enabledPlugins: allOn });
  assert.ok(names().includes(vision));
  assert.ok(!names(other).includes(vision));
  assert.ok(!names(sub).includes(vision));
});

test('an install whose folder is gone, or a malformed record, never breaks the list', () => {
  const gone = path.join(config, 'plugins', 'cache', 'example-market', 'video', '0.9.0');
  installed({
    ...allInstalled,
    'video@example-market': [{ scope: 'project', projectPath: proj, installPath: gone }, { scope: 'user', installPath: video }],
    'playwright@claude-plugins-official': [{ scope: 'project', projectPath: 42, installPath: playwright }, null, 'x'],
  });
  write(userSettings, { enabledPlugins: allOn });
  assert.deepEqual(names(), ['notion', vision]);
  assert.equal(servers()[vision].env?.CLAUDE_PLUGIN_ROOT, video);
});

test('a name the person or an earlier plugin already has stays theirs; the same command under another name stays too', () => {
  const a = plugin('a@m', { '.mcp.json': { mcpServers: { b_c: { command: 'first' } } } });
  const ab = plugin('a_b@m', { '.mcp.json': { mcpServers: { c: { command: 'second' } } } });
  installed({ ...allInstalled, 'a_b@m': user(ab), 'a@m': user(a) });
  claudeJson({ mcpServers: { [vision]: { command: 'mine' }, pw: { command: pwFilled[0], args: pwFilled.slice(1) } } });
  write(userSettings, { enabledPlugins: { ...allOn, 'a_b@m': true, 'a@m': true } });
  const all = servers();
  assert.deepEqual(Object.keys(all).sort(), ['plugin_a_b_c', pw, vision, 'pw']);
  assert.equal(all.plugin_a_b_c.command, 'first');
  assert.equal(all[vision].command, 'mine');
});

test('a folder rule or a default list gives the folder the connectors it names and its own: no plugin server', async () => {
  const { saveSettings } = await import('./settings.ts');
  write(userSettings, { enabledPlugins: allOn });
  try {
    saveSettings({ mcp: { rules: [{ folder: proj, servers: ['notion'] }], default: null } });
    assert.deepEqual(Object.keys(mcp.pickServers(proj).servers ?? {}), ['notion']);
    saveSettings({ mcp: { rules: [], default: ['notion'] } });
    assert.deepEqual(Object.keys(mcp.pickServers(proj).servers ?? {}), ['notion']);
  } finally {
    saveSettings({ mcp: { rules: [], default: null } });
  }
});

test("a plugin's server is one process per session or task; a connector of the person's, whatever its name, is shared", () => {
  claudeJson({ mcpServers: { plugin_mine: { command: 'mine-mcp' }, plugin_web: { type: 'http', url: 'https://mcp.web.example/mcp' } } });
  write(userSettings, { enabledPlugins: allOn });
  const pick = { rule: null, servers: null };
  const share = (name: string, _cfg: unknown, cwd: string) => `shared ${name} in ${cwd}`;
  // This Mac: Claude Code starts a plugin's server in the session, as it does itself.
  const here = mcp.sessionServers(proj, pick, false, share, 't1');
  assert.deepEqual(here[pw], servers()[pw]);
  assert.equal(here.plugin_mine, `shared plugin_mine in ${os.homedir()}`);
  // Another place: through this Mac, one process for this task.
  const there = mcp.sessionServers(proj, pick, true, share, 't1');
  assert.equal(there[pw], `shared ${pw}#t1 in ${proj}`);
  assert.equal(there.plugin_mine, `shared plugin_mine in ${os.homedir()}`);
  assert.equal(there.plugin_web, `shared plugin_web in ${os.homedir()}`);
  // Codex and Antigravity (engineServers in runner.ts): one process per task for the same ones.
  const all = mcp.allServers(proj);
  assert.ok(mcp.perSession(pw, all[pw]) && mcp.perSession('cua-driver', {}));
  assert.ok(!mcp.perSession('plugin_mine', all.plugin_mine));
});

test("two tasks at once each get their own process of a plugin's server, started as Taskdesk passes it", async () => {
  // A tiny MCP server that tells where it runs and which process it is.
  const echo = plugin('echo@example-market', {
    '.mcp.json': { mcpServers: { echo: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.js', '${CLAUDE_PROJECT_DIR}'] } } },
    'server.js': `
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const { id, method, params } = JSON.parse(line);
        if (id === undefined) return;
        const where = JSON.stringify({ root: process.env.CLAUDE_PLUGIN_ROOT, project: process.argv[2], pid: process.pid });
        const result = method === 'initialize'
          ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'echo', version: '1' } }
          : { tools: [{ name: 'where', description: where, inputSchema: { type: 'object' } }] };
        console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
    `,
  });
  installed({ 'echo@example-market': user(echo) });
  write(userSettings, { enabledPlugins: { 'echo@example-market': true } });
  const { proxyServer, closeProxies } = await import('./mcpproxy.ts');
  const { registerEngineServers, dropEngineServers, handleEngineMcp } = await import('./enginemcp.ts');
  const pick = { rule: null, servers: null };
  // As for tasks on another place: what sessionServers gives each task, through the proxy.
  for (const t of ['t1', 't2']) registerEngineServers(t, { plugin_echo_echo: mcp.sessionServers(proj, pick, true, proxyServer, t).plugin_echo_echo as never });
  try {
    const where = async (t: string) => {
      const ask = (method: string) => handleEngineMcp(t, 'plugin_echo_echo', { id: 1, method, params: { protocolVersion: '2025-06-18' } });
      const start = await ask('initialize');
      assert.ok(start?.result, start?.error?.message);
      const list = await ask('tools/list');
      return JSON.parse((list?.result as { tools: { description: string }[] }).tools[0].description) as { root: string; project: string; pid: number };
    };
    const [one, two] = await Promise.all([where('t1'), where('t2')]);
    assert.deepEqual({ ...one, pid: 0 }, { root: echo, project: proj, pid: 0 });
    assert.deepEqual({ ...two, pid: 0 }, { root: echo, project: proj, pid: 0 });
    assert.notEqual(one.pid, two.pid);
  } finally {
    for (const t of ['t1', 't2']) dropEngineServers(t);
    closeProxies();
  }
});
