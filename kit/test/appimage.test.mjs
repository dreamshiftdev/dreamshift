// Two simulated AppImage mounts in a private home. No installed Claude, FUSE or real account.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { after, test } from 'node:test'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-remount-')))
after(() => fs.rmSync(home, { recursive: true, force: true }))
process.env.HOME = home
delete process.env.TASKDESK_KIT_HOME
process.env.TASKDESK_KIT_SECRETS = 'file'
const { saveConnectors, refreshAppImageConnectors } = await import('../lib/connectors.mjs')
const file = path.join(home, '.claude.json')
const mount = id => path.join(home, 'mounts with spaces', '.mount_Taskde' + id, 'taskdesk/resources/service')
const paths = dir => ({ node: path.join(dir, 'runtime/bin/node'), bin: path.join(dir, 'kit/bin/taskdesk') })
const old = paths(mount('AAAAAA'))
const current = paths(mount('BBBBBB'))
const local = { type: 'stdio', command: process.execPath, args: ['-e', 'process.stdout.write("42")'] }
const web = { type: 'http', url: 'https://example.com/mcp', headers: { 'X-Example': 'one' } }
const stdio = (name, { node, bin } = old) => ({ type: 'stdio', command: node, args: [bin, 'run', name] })
const http = ({ node, bin }) => ({ type: 'http', url: web.url, headersHelper: `'${node}' '${bin}' headers web` })
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
const write = data => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 })

function bundle({ node, bin }) {
  fs.mkdirSync(path.dirname(node), { recursive: true })
  fs.mkdirSync(path.dirname(bin), { recursive: true })
  fs.symlinkSync(process.execPath, node)
  const kit = path.resolve(import.meta.dirname, '..')
  fs.copyFileSync(path.join(kit, 'bin/taskdesk'), bin)
  fs.cpSync(path.join(kit, 'lib'), path.resolve(bin, '../../lib'), { recursive: true })
  fs.copyFileSync(path.join(kit, 'recipes.json'), path.resolve(bin, '../../recipes.json'))
}

bundle(current)

test('a remount repairs both paths before the next invocation and does nothing on a second start', () => {
  bundle(old)
  saveConnectors({ browser: local, web })
  write({ mcpServers: { browser: stdio('browser'), web: http(old) }, projects: { untouched: true } })
  const run = () => {
    const { command, args } = read().mcpServers.browser
    return spawnSync(command, args, { encoding: 'utf8' })
  }
  assert.equal(run().stdout.trim(), '42')
  fs.rmSync(mount('AAAAAA'), { recursive: true })
  assert.equal(run().error.code, 'ENOENT')
  assert.equal(refreshAppImageConnectors(current), 2)
  assert.equal(run().stdout.trim(), '42')
  assert.deepEqual(read(), { mcpServers: { browser: stdio('browser', current), web: http(current) }, projects: { untouched: true } })
  const headers = spawnSync(read().mcpServers.web.headersHelper, { shell: true, encoding: 'utf8' })
  assert.equal(headers.status, 0, headers.stderr)
  assert.deepEqual(JSON.parse(headers.stdout), web.headers)
  const before = fs.statSync(file)
  assert.equal(refreshAppImageConnectors(current), 0)
  assert.equal(fs.statSync(file).ino, before.ino)
})

test('only exact kit registrations for eligible saved connectors move', () => {
  saveConnectors({ browser: local, missing: local, changed: local, off: { ...local, level: 'never' }, ask: { ...local, level: 'approval' }, protected: { ...local, protected: true }, web })
  const others = {
    foreign: stdio('foreign'),
    changed: { ...stdio('changed'), env: { EXTRA: 'keep' } },
    off: stdio('off'), ask: stdio('ask'), protected: stdio('protected'),
    web: { ...http(old), headersHelper: 'custom' },
  }
  write({ mcpServers: { ...others, browser: stdio('browser') }, projects: { example: { mcpServers: { browser: stdio('browser') } } } })
  const before = read()
  assert.equal(refreshAppImageConnectors(current), 1)
  assert.deepEqual(read(), { ...before, mcpServers: { ...others, browser: stdio('browser', current) } })
})

test('non-AppImage paths, missing bundles and unreadable settings stay untouched', () => {
  saveConnectors({ browser: local })
  write({ mcpServers: { browser: stdio('browser') } })
  const before = fs.statSync(file)
  assert.equal(refreshAppImageConnectors(paths(path.join(home, 'installed'))), 0)
  assert.equal(refreshAppImageConnectors(paths(mount('MISSING'))), 0)
  assert.equal(fs.statSync(file).ino, before.ino)
  fs.writeFileSync(file, '{')
  assert.equal(refreshAppImageConnectors(current), 0)
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
})

test('a locked file is left for Claude, and a later start can still repair it', () => {
  saveConnectors({ browser: local })
  const { command, args } = stdio('browser')
  write({ mcpServers: { browser: { command, args } } })
  fs.mkdirSync(file + '.lock')
  try {
    assert.equal(refreshAppImageConnectors(current), 0)
    assert.equal(read().mcpServers.browser.command, command)
  } finally {
    fs.rmdirSync(file + '.lock')
  }
  assert.equal(refreshAppImageConnectors(current), 1)
  assert.deepEqual(read().mcpServers.browser, stdio('browser', current))
})

test('a customized launcher, a different kit folder and an ordinary installation are not remounts', () => {
  saveConnectors({ browser: local, elsewhere: local, extra: local, mixed: local })
  const servers = {
    browser: stdio('browser', paths(path.join(home, 'other', 'taskdesk/resources/service'))),
    elsewhere: { ...stdio('elsewhere'), env: { TASKDESK_KIT_HOME: '/example' } },
    extra: { ...stdio('extra'), args: [old.bin, 'run', 'extra', '--custom'] },
    mixed: { ...stdio('mixed'), args: [current.bin, 'run', 'mixed'] },
  }
  write({ mcpServers: servers })
  assert.equal(refreshAppImageConnectors(current), 0)
  assert.deepEqual(read().mcpServers, servers)
})
