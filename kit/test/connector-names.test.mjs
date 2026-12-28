// A connector's name goes into the headersHelper command line that Claude Code runs in a shell (lib/connectors.mjs):
// a name with shell characters is refused, and one already saved never runs as a command of its own.
// Claude Code's own `mcp add-json` refuses such names today; the kit should not lean on that.
// HOME / TASKDESK_KIT_HOME are temp folders, keys in a file, a stand-in `claude` on the PATH.
// Run: node --test test/connector-names.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cknames-')))
// A stand-in `claude` that keeps `mcp add-json` / `mcp remove` in ~/.claude.json and checks no name.
const bin = path.join(root, 'fakebin')
fs.mkdirSync(bin)
fs.writeFileSync(
  path.join(bin, 'claude'),
  `#!${process.execPath}
const fs = require('fs'), f = process.env.HOME + '/.claude.json', a = process.argv.slice(2)
const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
j.mcpServers ??= {}
if (a[1] === 'add-json') j.mcpServers[a[2]] = JSON.parse(a[3])
if (a[1] === 'remove') delete j.mcpServers[a[2]]
fs.writeFileSync(f, JSON.stringify(j))
`,
  { mode: 0o755 },
)
process.env.PATH = `${bin}:${process.env.PATH}`
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { addConnector, loadConnectors, register, renameConnector, saveConnectors } = await import('../lib/connectors.mjs')

const linear = { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } }

test('--name with shell characters, capitals or an underscore is refused', async () => {
  saveConnectors({})
  for (const bad of ['x;touch pwned', 'x$(id)', 'Work', 'work_mail', '-x', ''])
    await assert.rejects(addConnector('linear', { name: bad, noPrompt: true, quiet: true }), /--name .*lower-case letters, digits and dashes/)
  assert.deepEqual(loadConnectors(), {})
})

test('a rename to a name with shell characters is refused', () => {
  saveConnectors({ linear })
  assert.throws(() => renameConnector('linear', 'x;id'), /lower-case letters, digits and dashes/)
  assert.deepEqual(Object.keys(loadConnectors()), ['linear'])
})

test('a plain name stays unquoted in the helper, and a saved odd name is quoted so it never runs', () => {
  register('linear', linear)
  const odd = `x;touch '${path.join(root, 'pwned')}'`
  register(odd, linear)
  const reg = JSON.parse(fs.readFileSync(path.join(root, '.claude.json'), 'utf8')).mcpServers
  assert.match(reg.linear.headersHelper, /dreamshift' headers linear$/)
  // Run what Claude Code would run: the name reaches `taskdesk headers` as one argument, and nothing else runs.
  spawnSync('/bin/sh', ['-c', reg[odd].headersHelper], { env: process.env, encoding: 'utf8' })
  assert.equal(fs.existsSync(path.join(root, 'pwned')), false)
})

test('an own OAuth app keeps its secret only under the connector\'s own key, never another key', async () => {
  const http = await import('node:http')
  const srv = http.createServer((req, res) => res.writeHead(401, { 'www-authenticate': 'Bearer' }).end())
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${srv.address().port}/mcp`
  try {
    saveConnectors({})
    for (const other of ['GITHUB_TOKEN', 'LINEAR_API_KEY', 'ACME_OAUTH_CLIENT_SECRET', 'ACME_CLIENT_SECRET', 'MCP_OTHER_CLIENT_SECRET'])
      await assert.rejects(addConnector(url, { name: 'acme', clientId: 'app', clientSecretKey: other, noPrompt: true, quiet: true }), /--client-secret-key: MCP_ACME_CLIENT_SECRET, this connector's own/, other)
    assert.deepEqual(loadConnectors(), {})
    await addConnector(url, { name: 'acme', clientId: 'app', clientSecretKey: 'MCP_ACME_CLIENT_SECRET', noPrompt: true, quiet: true })
    assert.deepEqual(loadConnectors().acme.oauthClient, { id: 'app', secret: '${MCP_ACME_CLIENT_SECRET}' })
    // A second account: its name, its key.
    await addConnector(url, { account: 'work', name: 'acme-work', clientId: 'app2', clientSecretKey: 'MCP_ACME_WORK_CLIENT_SECRET', noPrompt: true, quiet: true })
    assert.equal(loadConnectors()['acme-work'].oauthClient.secret, '${MCP_ACME_WORK_CLIENT_SECRET}')
    // Without a secret (an app that has none) as before.
    await addConnector(url, { name: 'plain', clientId: 'app3', noPrompt: true, quiet: true })
    assert.deepEqual(loadConnectors().plain.oauthClient, { id: 'app3' })
    // A key another connector reads is never this one's secret.
    saveConnectors({ ...loadConnectors(), other: { source: 'registry', registryName: 'io.example/other', type: 'http', url, headers: { 'X-Key': '${MCP_SHOP_CLIENT_SECRET}' } } })
    await assert.rejects(addConnector(url, { name: 'shop', clientId: 'app4', clientSecretKey: 'MCP_SHOP_CLIENT_SECRET', noPrompt: true, quiet: true }), /MCP_SHOP_CLIENT_SECRET is a key of other/)
    assert.equal(loadConnectors().shop, undefined)
  } finally {
    srv.close()
  }
})

test('two entries from outside whose key names meet: the second never reads the first one\'s key', async () => {
  const entry = (name, title, key) => ({ name, title, version: '1.0.0', description: 'x', remotes: [{ type: 'streamable-http', url: `https://mcp.${title.toLowerCase().replace(/\W/g, '')}.example.com/mcp`, headers: [{ name: 'X-Key', value: `{${key}}`, isSecret: true }] }] })
  const files = { '/notion.json': entry('io.example/notion', 'Notion', 'API_KEY'), '/notion-api.json': entry('io.example/notion-api', 'Notion API', 'KEY') }
  const real = globalThis.fetch
  globalThis.fetch = async u => (files[new URL(u).pathname] ? new Response(JSON.stringify(files[new URL(u).pathname])) : new Response('', { status: 404 }))
  const at = p => `https://reg.example.com${p}`
  try {
    saveConnectors({})
    assert.equal(await addConnector(at('/notion.json'), { noPrompt: true, quiet: true }), 'notion')
    assert.deepEqual(loadConnectors().notion.headers, { 'X-Key': '${MCP_NOTION_API_KEY}' })
    await assert.rejects(addConnector(at('/notion-api.json'), { noPrompt: true, quiet: true }), /MCP_NOTION_API_KEY is the key of notion: add this one under another name/)
    await assert.rejects(addConnector(at('/notion-api.json'), { plan: true }), /MCP_NOTION_API_KEY is the key of notion/)
    assert.deepEqual(Object.keys(loadConnectors()), ['notion'])
    // Under a name of its own it gets a key of its own.
    assert.equal(await addConnector(at('/notion-api.json'), { name: 'napi', noPrompt: true, quiet: true }), 'napi')
    assert.deepEqual(loadConnectors().napi.headers, { 'X-Key': '${MCP_NAPI_KEY}' })
    // Added again under its own name, it keeps its key.
    assert.equal(await addConnector(at('/notion.json'), { name: 'notion', noPrompt: true, quiet: true }), 'notion')
  } finally {
    globalThis.fetch = real
  }
})
