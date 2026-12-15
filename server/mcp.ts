// Connectors (MCP servers) per folder. Every Claude session starts its own copy of every local (stdio) server, so
// a rule "this folder gets only these servers" saves memory in sessions that never use the others.
// The server definitions come from ~/.claude.json: read only, taskdesk owns that file. A folder's .mcp.json servers
// count once approved, in ~/.claude.json or in Claude Code's settings files (mcpjsonApproval). The local servers of the
// person's enabled Claude Code plugins come too (pluginServers).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { cleanMcp, getSettings, type McpRule, type McpSettings } from './settings.ts';
import { isMultiplayer, type Person } from './people.ts';
import { DATA_DIR } from './store.ts';
import { kitHome, listConnectors, type KitPerson } from './kit.ts';
import { serversOf } from '../kit/lib/plugins.mjs';

const CLAUDE_JSON = path.join(os.homedir(), '.claude.json');
const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const USER_SETTINGS = path.join(CLAUDE_DIR, 'settings.json');
const PLUGINS_DIR = path.join(CLAUDE_DIR, 'plugins');

type McpjsonApproval = { enabledMcpjsonServers?: string[]; disabledMcpjsonServers?: string[]; enableAllProjectMcpServers?: boolean };
/** An entry of allowedMcpServers or deniedMcpServers. */
type Policy = { serverName?: unknown; serverCommand?: unknown; serverUrl?: unknown };
type Settings = McpjsonApproval & { enabledPlugins?: unknown; allowedMcpServers?: unknown; deniedMcpServers?: unknown };
/** `on`: the file may turn something on (Claude Code's trust rule, settingsFiles); null: git could not tell whether it
 *  tracks the folder's .claude/settings.local.json. `bad`: the file is there and does not read. */
type SettingsFile = { s: Settings; on: boolean | null; bad?: true };
type ProjectEntry = McpjsonApproval & { mcpServers?: Record<string, McpServerConfig>; hasTrustDialogAccepted?: boolean };
type ClaudeJson = {
  mcpServers?: Record<string, McpServerConfig>;
  projects?: Record<string, ProjectEntry>;
};

function readClaudeJson(): ClaudeJson {
  try {
    return JSON.parse(fs.readFileSync(CLAUDE_JSON, 'utf8')) as ClaudeJson;
  } catch {
    return {};
  }
}

/** The connectors Claude Code has for every folder (user scope), by name, with their kind. */
export function userServers(): { name: string; local: boolean }[] {
  // Multiplayer: the service's own connectors are nobody's; each person has theirs in their taskdesk.
  const servers = isMultiplayer() ? {} : (readClaudeJson().mcpServers ?? {});
  return Object.entries(servers)
    .map(([name, s]) => ({ name, local: !s.type || s.type === 'stdio' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const expand = (p: string, home = os.homedir()) => path.resolve(p.trim().replace(/^~(?=$|\/)/, home));
const inside = (cwd: string, folder: string) => cwd === folder || cwd.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/** The rule for a folder: the one with the longest matching folder; null = the default. `~` is `home`. */
export function ruleFor(cwd: string, rules: McpRule[] = getSettings().mcp.rules, home = os.homedir()): McpRule | null {
  const dir = path.resolve(cwd);
  let best: McpRule | null = null;
  for (const r of rules) {
    if (!r.folder.trim()) continue;
    const f = expand(r.folder, home);
    if (inside(dir, f) && (!best || f.length > expand(best.folder, home).length)) best = r;
  }
  return best;
}

/** Claude Code's settings files for a folder, the user's first and the folder's local one last (it wins). `on`: Claude
 *  Code's trust rule lets the file turn something on, so a repository cannot turn on its own servers or plugins:
 *  the user's settings.json always, .claude/settings.local.json only when git does not track it (the person's own file),
 *  and the checked-in .claude/settings.json only in a folder the person trusted (hasTrustDialogAccepted on it or a
 *  folder above). Every file may turn something off. In the home folder .claude/settings.json is the user's file: read
 *  once, as the user's. */
function settingsFiles(cwd: string, j: ClaudeJson): SettingsFile[] {
  const out: SettingsFile[] = [];
  const files = [[USER_SETTINGS, 'user'], [path.join(cwd, '.claude', 'settings.json'), 'shared'], [path.join(cwd, '.claude', 'settings.local.json'), 'local']] as const;
  for (const [f, source] of files) {
    if (source !== 'user' && sameFile(f, USER_SETTINGS)) continue;
    const s = readSettings(f);
    if (s === 'bad') out.push({ s: {}, on: false, bad: true });
    if (!s || s === 'bad') continue;
    const git = source === 'local' ? tracked(cwd, f) : false;
    out.push({ s, on: source === 'shared' ? trusted(cwd, j) : git === null ? null : !git });
  }
  return out;
}

/** The same file, also when one path goes through a link. */
function sameFile(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

/** The settings files of the folders above this one (.claude/settings.json and settings.local.json; the user's own
 *  aside), above the folder as given and above the folder its links lead to. Whether Claude Code reads them for a
 *  subfolder is not known here, so they may only turn a plugin off or limit its servers (`on` false). A folder that
 *  does not resolve counts as a file that does not read. */
function aboveFiles(cwd: string): SettingsFile[] {
  let real: string;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    return [{ s: {}, on: false, bad: true }];
  }
  const dirs = new Set<string>();
  for (const start of [cwd, real]) {
    for (let d = path.dirname(start); ; d = path.dirname(d)) {
      dirs.add(d);
      if (path.dirname(d) === d) break;
    }
  }
  const out: SettingsFile[] = [];
  for (const d of dirs) {
    for (const f of [path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json')]) {
      const s = sameFile(f, USER_SETTINGS) ? null : readSettings(f);
      if (s) out.push(s === 'bad' ? { s: {}, on: false, bad: true } : { s, on: false });
    }
  }
  return out;
}

/** A settings file: null when there is none, 'bad' when it is there and does not read (unreadable, not JSON, not an
 *  object). A leading byte order mark is skipped (the Agent SDK skips one too). */
function readSettings(f: string): Settings | null | 'bad' {
  let text: string;
  try {
    text = fs.readFileSync(f, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'bad';
  }
  try {
    const s: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    return s && typeof s === 'object' && !Array.isArray(s) ? (s as Settings) : 'bad';
  } catch {
    return 'bad';
  }
}

/** A folder's .mcp.json approvals: ~/.claude.json's entry, then the settings files that may turn a server on (a
 *  settings.local.json git could not check counts, as it always did). A disabled server stays out whichever file says so. */
function mcpjsonApproval(cwd: string, j: ClaudeJson, files: SettingsFile[]): McpjsonApproval {
  const proj = j.projects?.[cwd] ?? {};
  const out = { enabledMcpjsonServers: [...(proj.enabledMcpjsonServers ?? [])], disabledMcpjsonServers: [...(proj.disabledMcpjsonServers ?? [])], enableAllProjectMcpServers: proj.enableAllProjectMcpServers };
  for (const { s, on } of files) {
    if (Array.isArray(s.disabledMcpjsonServers)) out.disabledMcpjsonServers.push(...s.disabledMcpjsonServers);
    if (on === false) continue;
    if (Array.isArray(s.enabledMcpjsonServers)) out.enabledMcpjsonServers.push(...s.enabledMcpjsonServers);
    if (typeof s.enableAllProjectMcpServers === 'boolean') out.enableAllProjectMcpServers = s.enableAllProjectMcpServers;
  }
  return out;
}

/** The person accepted Claude Code's trust dialog for this folder or a folder above it. */
function trusted(cwd: string, j: ClaudeJson): boolean {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (j.projects?.[d]?.hasTrustDialogAccepted === true) return true;
    if (path.dirname(d) === d) return false;
  }
}

/** git tracks the file (it came with the repository): true; false when it does not, or outside a repository (no .git
 *  in the folder or above it, its links resolved: the person's own file); null when git could not tell (not installed,
 *  a Mac without the Command Line Tools, a repository git refuses, a timeout) or the folder does not resolve. */
function tracked(cwd: string, file: string): boolean | null {
  let real: string;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    return null;
  }
  for (let d = real; !fs.existsSync(path.join(d, '.git')); d = path.dirname(d)) if (path.dirname(d) === d) return false;
  try {
    execFileSync('git', ['-C', cwd, 'ls-files', '--error-unmatch', '--', file], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch (e) {
    return (e as { status?: number | null }).status === 1 ? false : null; // 1: git knows no such file
  }
}

/** Servers that belong to this folder only (local scope in ~/.claude.json, approved .mcp.json): a rule never removes them. */
function folderServers(cwd: string, j: ClaudeJson, files: SettingsFile[]): Record<string, McpServerConfig> {
  const proj = j.projects?.[cwd] ?? {};
  const approved = mcpjsonApproval(cwd, j, files);
  const out: Record<string, McpServerConfig> = {};
  // .mcp.json in the folder or above it; the nearest one wins.
  for (let d = cwd; ; d = path.dirname(d)) {
    try {
      const file = JSON.parse(fs.readFileSync(path.join(d, '.mcp.json'), 'utf8')) as { mcpServers?: Record<string, McpServerConfig> };
      for (const [name, s] of Object.entries(file.mcpServers ?? {})) {
        const ok = !approved.disabledMcpjsonServers?.includes(name) && (approved.enableAllProjectMcpServers || approved.enabledMcpjsonServers?.includes(name));
        if (ok && !(name in out)) out[name] = s;
      }
    } catch {
      // no .mcp.json here
    }
    if (d === path.dirname(d)) break;
  }
  return { ...out, ...(proj.mcpServers ?? {}) };
}

type PluginInstall = { scope?: unknown; installPath?: unknown; projectPath?: unknown };
type ServerCfg = { type?: unknown; command?: unknown; args?: unknown; env?: unknown };
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** ${VAR} and ${VAR:-default} from this computer's environment, as Claude Code and mcpproxy.ts expand them. */
const expandEnv = (s: string) => s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, k: string, d?: string) => process.env[k] ?? d ?? '');

let managedForTest: string[] | null = null;
/** Tests: the paths the managed-settings check looks at instead of this computer's (null: this computer's again). */
export const setManagedPathsForTest = (paths: string[] | null) => void (managedForTest = paths);

/** Where Claude Code's managed settings would be; null when that is not knowable here (WSL, where Windows' policy, in
 *  its registry, can apply too). */
function managedPaths(): string[] | null {
  if (managedForTest) return managedForTest;
  if (process.platform !== 'darwin') return /microsoft/i.test(os.release()) ? null : ['/etc/claude-code'];
  const mdm = 'com.anthropic.claudecode.plist';
  try {
    return ['/Library/Application Support/ClaudeCode', path.join('/Library/Managed Preferences', mdm), path.join('/Library/Managed Preferences', os.userInfo().username, mdm)];
  } catch {
    return null; // no user name for the per-user MDM profile
  }
}

/** An organization's Claude Code policy may apply here: its folder (managed-settings.json, managed-settings.d,
 *  managed-mcp.json), an MDM profile, server-managed settings Claude Code fetched (remote-settings.json; `{}` without
 *  any), or one Taskdesk cannot see. Such a policy admits and denies plugins and servers (enabledPlugins,
 *  allowedMcpServers, strictKnownMarketplaces, …), which Taskdesk does not merge. */
function claudeManaged(): boolean {
  const paths = managedPaths();
  if (!paths || paths.some((p) => fs.existsSync(p))) return true;
  const remote = readSettings(path.join(CLAUDE_DIR, 'remote-settings.json'));
  return remote === 'bad' || (!!remote && Object.keys(remote).length > 0);
}

/** The plugin's folder for this folder: its install for exactly this folder (project or local scope) before the one for
 *  every folder (user scope). An install whose folder is gone does not count. */
function pluginRoot(installs: unknown, cwd: string): string | null {
  const all = (Array.isArray(installs) ? installs : [installs]).filter((i): i is PluginInstall & { installPath: string } => !!i && typeof i === 'object' && typeof (i as PluginInstall).installPath === 'string');
  const here = all.filter((i) => (i.scope === 'project' || i.scope === 'local') && typeof i.projectPath === 'string' && path.resolve(i.projectPath) === cwd);
  const every = all.filter((i) => (i.scope === 'user' || i.scope === undefined) && i.projectPath === undefined);
  return [...here, ...every].map((i) => i.installPath).find((p) => path.isAbsolute(p) && fs.existsSync(p)) ?? null;
}

/** An entry of allowedMcpServers (`allow`) or deniedMcpServers as Claude Code's settings schema takes it: exactly one of
 *  serverName, serverCommand (not empty) and serverUrl; an allowed name only of letters, digits, - and _ (so never a
 *  plugin's own plugin:<plugin>:<server>), a denied one not empty and without spaces around it. */
function policyEntry(e: unknown, allow: boolean): e is Policy {
  if (!e || typeof e !== 'object') return false;
  const { serverName: n, serverCommand: c, serverUrl: u } = e as Policy;
  if ([n, c, u].filter((v) => v !== undefined).length !== 1) return false;
  if (n !== undefined) return typeof n === 'string' && (allow ? /^[a-zA-Z0-9_-]+$/.test(n) : n.trim() !== '' && n === n.trim());
  return c !== undefined ? strings(c) && c.length > 0 : typeof u === 'string';
}
const sameCommand = (e: Policy, cmd: string[]) => strings(e.serverCommand) && e.serverCommand.length === cmd.length && e.serverCommand.every((x, i) => x === cmd[i]);

/** allowedMcpServers and deniedMcpServers for a plugin's local server, by its names and its command. A denial of the
 *  plugin's own name (plugin:<plugin>:<server>) or of the one a session here gets (plugin_<plugin>_<server>) keeps it
 *  out; an allowlist admits it by the latter, as Claude Code admits the server Taskdesk passes it. The command counts
 *  as the plugin writes it, with the plugin's paths filled in, and with ${VAR}s expanded (which one Claude Code
 *  compares is not known here): a denial of any of them keeps it out, an allowlist must admit all of them. Once any file's
 *  allowlist has serverCommand entries (`byCommand`, also from a file that may not admit), a local server is admitted by
 *  its command only. `allowed` null: no allowlist. */
function admitted(own: string, name: string, cmds: string[][], denied: Policy[], allowed: { entries: Policy[]; byCommand: boolean } | null): boolean {
  if (denied.some((e) => e.serverName === own || e.serverName === name || cmds.some((c) => sameCommand(e, c)))) return false;
  if (!allowed) return true;
  if (!allowed.byCommand) return allowed.entries.some((e) => e.serverName === name);
  return cmds.every((c) => allowed.entries.some((e) => sameCommand(e, c)));
}

/** The configs pluginServers made: a plugin's server, whatever its name (perSession). */
const fromPlugin = new WeakSet<object>();

/**
 * The local (stdio) MCP servers of the person's Claude Code plugins in this folder. Under strictMcpConfig Claude Code
 * connects no plugin server itself, so they come from here, as Claude Code reads them: a plugin installed for every
 * folder or for exactly this one (installed_plugins.json) counts when a settings file that may turn it on says true in
 * enabledPlugins and no later one (the folder's own come last) says anything else; installed but never turned on is
 * off, as `claude plugin list` shows. Its servers come from its .mcp.json and plugin.json (serversOf in
 * kit/lib/plugins.mjs), with the plugin's paths filled in and in their environment.
 * Fail closed: none where an organization's policy may apply (claudeManaged) or Claude Code runs with another config
 * folder (CLAUDE_CONFIG_DIR: its plugins, settings and sign-ins are not the ones read here); none while a settings file
 * (the folder's, one above it, the user's) or a deniedMcpServers list in one does not read; none turned on by a
 * .claude/settings.local.json git could not check, or by a file above the folder (`files`: those may only turn off).
 * A server a denial names or an allowedMcpServers list does not admit (admitted), and one that needs the plugin's
 * options from Claude Code's own store (${user_config.…}) stay out. So do remote (http, sse) ones: Claude Code keeps
 * their sign-ins under its own name for them (plugin:<plugin>:<server>), which a session here does not use. A name
 * that one of `have` or an earlier plugin (by id) has stays theirs.
 */
function pluginServers(cwd: string, files: SettingsFile[], have: Record<string, McpServerConfig>): Record<string, McpServerConfig> {
  if (process.env.CLAUDE_CONFIG_DIR || claudeManaged() || files.some((f) => f.bad)) return {};
  let installed: unknown;
  try {
    installed = (JSON.parse(fs.readFileSync(path.join(PLUGINS_DIR, 'installed_plugins.json'), 'utf8')) as { plugins?: unknown }).plugins;
  } catch {
    return {}; // no plugin installed, or the file does not read
  }
  if (!installed || typeof installed !== 'object') return {};
  const enabled = new Map<string, boolean>();
  const denied: Policy[] = [];
  let allowed = null as { entries: Policy[]; byCommand: boolean } | null;
  for (const { s, on } of files) {
    // Only true turns a plugin on (a list of versions leaves it off), and only from a file that may turn it on.
    for (const [id, v] of Object.entries(s.enabledPlugins && typeof s.enabledPlugins === 'object' ? s.enabledPlugins : {})) {
      if (v !== true) enabled.set(id, false);
      else if (on === true) enabled.set(id, true);
    }
    if (s.deniedMcpServers !== undefined) {
      if (!Array.isArray(s.deniedMcpServers) || !s.deniedMcpServers.every((e) => policyEntry(e, false))) return {};
      denied.push(...(s.deniedMcpServers as Policy[]));
    }
    // An allowlist in any file limits, and its command entries make the command count; only a file that may turn
    // something on adds entries that admit, and an entry Claude Code would refuse admits nothing.
    if (s.allowedMcpServers !== undefined) {
      const entries = Array.isArray(s.allowedMcpServers) ? s.allowedMcpServers.filter((e) => policyEntry(e, true)) : [];
      allowed = { entries: [...(allowed?.entries ?? []), ...(on === true ? entries : [])], byCommand: !!allowed?.byCommand || entries.some((e) => e.serverCommand !== undefined) };
    }
  }
  const out: Record<string, McpServerConfig> = {};
  for (const id of Object.keys(installed).sort()) {
    const root = enabled.get(id) === true ? pluginRoot((installed as Record<string, unknown>)[id], cwd) : null;
    if (!root) continue;
    let servers: Record<string, object>;
    try {
      servers = serversOf(root);
    } catch {
      continue; // a broken plugin file never stops a session
    }
    const plugin = id.split('@')[0];
    const vars: Record<string, string> = { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: path.join(PLUGINS_DIR, 'data', id.replace(/[^A-Za-z0-9_-]/g, '-')), CLAUDE_PROJECT_DIR: cwd };
    for (const [key, raw] of Object.entries(servers) as [string, ServerCfg][]) {
      // Its tools then have the names Claude Code gives them: mcp__plugin_<plugin>_<server>__<tool>.
      const name = `plugin_${plugin}_${key}`.replace(/[^A-Za-z0-9_-]/g, '_');
      if (name in have || name in out || (raw.type !== undefined && raw.type !== 'stdio') || typeof raw.command !== 'string' || !strings(raw.args ?? [])) continue;
      if (raw.env !== undefined && !(raw.env && typeof raw.env === 'object' && strings(Object.values(raw.env)))) continue;
      const text = JSON.stringify(raw);
      if (text.includes('${user_config.')) continue;
      const cfg = JSON.parse(text.replace(/\$\{(CLAUDE_PLUGIN_ROOT|CLAUDE_PLUGIN_DATA|CLAUDE_PROJECT_DIR)\}/g, (_, k: string) => JSON.stringify(vars[k]).slice(1, -1))) as { command: string; args?: string[]; env?: Record<string, string> };
      const cmd = [cfg.command, ...(cfg.args ?? [])];
      if (!admitted(`plugin:${plugin}:${key}`, name, [[raw.command, ...((raw.args as string[] | undefined) ?? [])], cmd, cmd.map(expandEnv)], denied, allowed)) continue;
      // Only the keys of a local server: a plugin's own extra keys (_meta, …) stay in its file.
      const server = { command: cfg.command, ...(cfg.args ? { args: cfg.args } : {}), env: { ...vars, ...(cfg.env ?? {}) } };
      fromPlugin.add(server);
      out[name] = server;
    }
  }
  return out;
}

export type McpPick = {
  /** The rule's folder, or null for the default. */
  rule: string | null;
  /** null: no limit, the session gets everything Claude Code has (as without rules). */
  servers: Record<string, McpServerConfig> | null;
};

/** The connectors a Claude session in this folder gets. */
export function pickServers(cwd: string): McpPick {
  // Multiplayer: never the service's own connectors (a person's session uses personSessionMcp).
  if (isMultiplayer()) return { rule: null, servers: {} };
  const rule = ruleFor(cwd);
  const allowed = rule ? rule.servers : getSettings().mcp.default;
  if (!allowed) return { rule: null, servers: null };
  const j = readClaudeJson();
  const user = j.mcpServers ?? {};
  const servers: Record<string, McpServerConfig> = {};
  for (const name of allowed) if (user[name]) servers[name] = user[name];
  const dir = path.resolve(cwd);
  return { rule: rule?.folder ?? null, servers: { ...servers, ...folderServers(dir, j, settingsFiles(dir, j)) } };
}

/** Every connector a Claude session in this folder has without rules: user scope, the folder's own, and the local
 *  servers of the person's enabled Claude Code plugins. */
export function allServers(cwd: string): Record<string, McpServerConfig> {
  if (isMultiplayer()) return {};
  const j = readClaudeJson();
  const dir = path.resolve(cwd);
  const files = settingsFiles(dir, j);
  const own = { ...(j.mcpServers ?? {}), ...folderServers(dir, j, files) };
  return { ...own, ...pluginServers(dir, [...files, ...aboveFiles(dir)], own) };
}

const PER_SESSION = new Set(['cua-driver']);
/** Local connectors that keep state per client and so stay one process per session: Cua Driver, and a plugin's server
 *  (made by pluginServers, whatever its name), which Claude Code starts per session too; Taskdesk cannot tell which
 *  plugin servers keep state (Playwright keeps its browser). */
export const perSession = (name: string, cfg: unknown) => PER_SESSION.has(name) || (!!cfg && typeof cfg === 'object' && fromPlugin.has(cfg));

/**
 * How a session gets each connector. shared(name, cfg, cwd) turns a connector into the shared one of this service.
 * Remote places: every connector is shared (they run on this Mac); a plugin's server one process per task (named
 * `<name>#<task>`). This Mac: local (stdio) connectors are shared, one process for all sessions, except perSession
 * ones; HTTP connectors stay in the session (they cost no process).
 * User-scope connectors start in the home folder, so every folder shares them; a folder's own start in that folder.
 */
export function sessionServers<T>(cwd: string, pick: McpPick, remote: boolean, shared: (name: string, cfg: McpServerConfig, cwd: string) => T, task = ''): Record<string, McpServerConfig | T> {
  const dir = path.resolve(cwd);
  const user = readClaudeJson().mcpServers ?? {};
  const out: Record<string, McpServerConfig | T> = {};
  for (const [name, cfg] of Object.entries(pick.servers ?? allServers(dir))) {
    const local = !cfg.type || cfg.type === 'stdio';
    if (!remote && (!local || perSession(name, cfg))) {
      out[name] = cfg;
      continue;
    }
    const userScope = JSON.stringify(user[name]) === JSON.stringify(cfg);
    out[name] = shared(task && fromPlugin.has(cfg) ? `${name}#${task}` : name, cfg, userScope ? os.homedir() : dir);
  }
  return out;
}

// --- Multiplayer: each person's connectors come from their own taskdesk -------------------------------------
//
// A person's Claude session runs as their Linux user and reads their own ~/.claude.json, where their taskdesk
// registers their connectors (local ones as `taskdesk run <name>`, or every one as http to their gateway). When
// Taskdesk names the connectors itself (a folder limit, a fresh scheduled run) it points them at the gateway with
// `taskdesk headers <name> --gateway` as the headersHelper (run as them), which prints the gateway's key for every
// kind of connector. Taskdesk adds no connector of its own there (only its task tools and the server browser). The person's folder rules live in
// <DATA_DIR>/people/<id>/mcp.json; a folder with a limit gets exactly those connectors of the person's gateway.

const rulesFile = (person: string) => path.join(DATA_DIR, 'people', person, 'mcp.json');

/** The person's folder rules (first time: the ones the migration copied into their settings.json). */
export function personRules(person: string): McpSettings {
  try {
    return cleanMcp(JSON.parse(fs.readFileSync(rulesFile(person), 'utf8')));
  } catch {
    // none saved yet
  }
  try {
    const s = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'people', person, 'settings.json'), 'utf8')) as { mcp?: unknown };
    return cleanMcp(s.mcp);
  } catch {
    return { rules: [], default: null };
  }
}

export function savePersonRules(person: string, v: unknown): McpSettings {
  const clean = cleanMcp(v);
  const file = rulesFile(person);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
  fs.renameSync(tmp, file);
  return clean;
}

/** How a person's session reaches one of their connectors: their gateway, the key from their kit (run as them). */
export function gatewayServer(person: Pick<Person, 'id' | 'linuxUser' | 'gateway'>, name: string): McpServerConfig {
  return {
    type: 'http',
    url: `http://127.0.0.1:${person.gateway.port}/u/${encodeURIComponent(person.id)}/mcp/${encodeURIComponent(name)}`,
    // --gateway: the gateway's bearer key also for a connector the person's kit runs itself (stdio in ~/.claude.json),
    // whose own headers would be empty and get a 403 from the gateway.
    headersHelper: `${kitHome(person)}/.local/bin/taskdesk headers ${name} --gateway`,
  } as McpServerConfig;
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const known = new Map<string, { at: number; names: Promise<string[]> }>();
/** The person's registered connectors, from their kit (cached for a minute; null when the kit cannot be asked). */
async function personServerNames(person: KitPerson): Promise<string[] | null> {
  const hit = known.get(person.id);
  if (hit && Date.now() - hit.at < 60_000) return hit.names.catch(() => null);
  const names = listConnectors(person, false).then((l) => l.filter((c) => c.state === 'registered').map((c) => c.name));
  known.set(person.id, { at: Date.now(), names });
  return names.catch(() => {
    known.delete(person.id);
    return null;
  });
}
/** Every registered connector of the person's gateway (what their Claude Code reads from ~/.claude.json without a
 *  folder rule), for engines that do not read that file (Codex, Antigravity). */
export async function personAllServers(person: Pick<Person, 'id' | 'linuxUser' | 'gateway'>): Promise<Record<string, McpServerConfig>> {
  const out: Record<string, McpServerConfig> = {};
  for (const name of (await personServerNames(person)) ?? []) if (NAME.test(name)) out[name] = gatewayServer(person, name);
  return out;
}
/** After an add or remove: ask the kit again next time. */
export const forgetPersonServers = (person: string) => void known.delete(person);

export type PersonMcp = {
  pick: McpPick;
  /** Connectors to pass to the session (only with a limit; otherwise the session reads its own ~/.claude.json). */
  servers: Record<string, McpServerConfig>;
  /** strictMcpConfig: true only when a rule limits the folder. */
  strict: boolean;
};

/** The connectors a person's session in this folder gets. */
export async function personSessionMcp(person: Person, cwd: string): Promise<PersonMcp> {
  const s = personRules(person.id);
  const rule = ruleFor(cwd, s.rules, kitHome(person));
  const allowed = rule ? rule.servers : s.default;
  if (!allowed) return { pick: { rule: null, servers: null }, servers: {}, strict: false };
  const have = await personServerNames(person);
  const servers: Record<string, McpServerConfig> = {};
  for (const name of allowed) if (NAME.test(name) && (!have || have.includes(name))) servers[name] = gatewayServer(person, name);
  return { pick: { rule: rule?.folder ?? null, servers }, servers, strict: true };
}

/** A fresh scheduled run that names its connectors (WorkflowJob.connectors): those of the person's gateway only. */
export async function personNamedServers(person: Person, names: string[]): Promise<Record<string, McpServerConfig>> {
  const have = await personServerNames(person);
  const out: Record<string, McpServerConfig> = {};
  for (const name of names) if (NAME.test(name) && (!have || have.includes(name))) out[name] = gatewayServer(person, name);
  return out;
}
