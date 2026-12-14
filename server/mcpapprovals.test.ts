// A project's .mcp.json servers that the person approved in Claude Code reach a Taskdesk session in that folder.
// Claude Code reads the approval (enabledMcpjsonServers / enableAllProjectMcpServers / disabledMcpjsonServers) from
// its settings files (~/.claude/settings.json, the project's .claude/settings.json and .claude/settings.local.json);
// its approval dialog writes .claude/settings.local.json and leaves ~/.claude.json's per-project lists empty.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mcpappr-'));
process.env.HOME = home;
const proj = path.join(home, 'Source', 'app');
fs.mkdirSync(path.join(proj, '.claude'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
// What Claude Code leaves in ~/.claude.json for the project: empty lists.
const claudeJson = (p: object) => fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: {}, projects: { [proj]: p } }));
claudeJson({ enabledMcpjsonServers: [], disabledMcpjsonServers: [] });
fs.writeFileSync(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'db-mcp', args: [] } } }));

const mcp = await import('./mcp.ts');

const userSettings = path.join(home, '.claude', 'settings.json');
const shared = path.join(proj, '.claude', 'settings.json');
const local = path.join(proj, '.claude', 'settings.local.json');
const names = () => Object.keys(mcp.allServers(proj));

afterEach(() => {
  for (const f of [userSettings, shared, local]) fs.rmSync(f, { force: true });
  claudeJson({ enabledMcpjsonServers: [], disabledMcpjsonServers: [] });
});

test('a .mcp.json server approved in .claude/settings.local.json (where Claude Code writes it) is in the session', () => {
  fs.writeFileSync(local, JSON.stringify({ enableAllProjectMcpServers: true, enabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), ['db']);
});

test('a .mcp.json server approved in ~/.claude/settings.json is in the session', () => {
  fs.writeFileSync(userSettings, JSON.stringify({ enabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), ['db']);
});

test('a .mcp.json server approved in the project .claude/settings.json is in the session', () => {
  fs.writeFileSync(shared, JSON.stringify({ enableAllProjectMcpServers: true }));
  assert.deepEqual(names(), ['db']);
});

test('disabledMcpjsonServers in a settings file keeps the server out, also when another file approves every one', () => {
  claudeJson({ enableAllProjectMcpServers: true });
  fs.writeFileSync(local, JSON.stringify({ disabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), []);
});

test('an approval in ~/.claude.json still counts; a server approved nowhere stays out', () => {
  assert.deepEqual(names(), []);
  claudeJson({ enabledMcpjsonServers: ['db'] });
  assert.deepEqual(names(), ['db']);
});
