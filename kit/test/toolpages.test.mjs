// A connector's tool list in pages (lib/toolpages.mjs), and the list the gateway keeps for "Asks you": whole, also once
// the sign-in is sealed. Real HTTP on 127.0.0.1 and a fake stdio MCP server that gives one tool a page.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckgw-pages-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { allTools } = await import('../lib/toolpages.mjs')
const { readCache, readOnlyTool, writeCache } = await import('../lib/protected.mjs')
const gw = await import('../lib/gateway.mjs')

const page = (names, nextCursor) => ({ result: { tools: names.map(name => ({ name })), ...(nextCursor === undefined ? {} : { nextCursor }) } })
/** A server with these pages by cursor ('-': the first), and what it was asked. */
function pages(by) {
  const asked = []
  return { asked, ask: async c => (asked.push(c), by[c ?? '-'] ?? { error: { code: -32602, message: 'Invalid cursor' } }) }
}
const names = r => r.answer.result.tools.map(t => t.name)

test('allTools: one page as it is; more pages in order, without a cursor', async () => {
  const one = pages({ '-': page(['a', 'b']) })
  assert.deepEqual(await allTools(one.ask), { answer: page(['a', 'b']), whole: true })
  assert.deepEqual(one.asked, [undefined])
  // An empty cursor is a cursor too.
  const three = pages({ '-': page(['a'], ''), '': page(['b'], 'z'), z: page(['c'], null) })
  assert.deepEqual(await allTools(three.ask), { answer: page(['a', 'b', 'c']), whole: true })
  assert.deepEqual(three.asked, [undefined, '', 'z'])
})

test('allTools: an error of the first page is the answer; one of a later page ends a list that is not whole', async () => {
  const none = pages({})
  assert.deepEqual(await allTools(none.ask), { answer: { error: { code: -32602, message: 'Invalid cursor' } }, whole: false })
  await assert.rejects(allTools(async () => { throw new Error('gone') }), /gone/)
  const half = await allTools(pages({ '-': page(['a'], 'x') }).ask)
  assert.deepEqual([names(half), half.whole], [['a'], false])
  const thrown = await allTools(async c => { if (c) throw new Error('gone'); return page(['a'], 'x') })
  assert.deepEqual([names(thrown), thrown.whole], [['a'], false])
})

test('allTools: a server that goes round, or never ends, is not asked for ever', async () => {
  const round = pages({ '-': page(['a'], 'x'), x: page(['b'], 'x') })
  assert.deepEqual([names(await allTools(round.ask)), round.asked.length], [['a', 'b'], 2])
  let n = 0
  const endless = await allTools(async () => page([`t${++n}`], `c${n}`))
  assert.deepEqual([n, endless.whole], [100, false])
})

const fake = path.join(root, 'paged-mcp.mjs')
fs.writeFileSync(
  fake,
  `import readline from 'node:readline'
const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
const tools = ['peek', 'poke', 'look'].map(name => ({ name, annotations: { readOnlyHint: name !== 'poke' }, inputSchema: { type: 'object' } }))
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'paged', version: '1' } } })
  if (m.method === 'tools/list') {
    const i = Number(m.params?.cursor ?? 0)
    return out({ jsonrpc: '2.0', id: m.id, result: { tools: [tools[i]], ...(i + 1 < tools.length ? { nextCursor: String(i + 1) } : {}) } })
  }
  if (m.method === 'tools/call') return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'ran ' + m.params.name }] } })
  if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
})
`,
)
const TOKEN = 'gw-test-token-0123456789'
async function start(connectors) {
  const dir = fs.mkdtempSync(path.join(root, 'own-'))
  const save = c => fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: c }))
  save(connectors)
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: TOKEN } }))
  const g = gw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir }, log: () => {}, runCommand: () => [process.execPath, fake] })
  await new Promise(r => (g.servers[0].listening ? r() : g.servers[0].once('listening', r)))
  const base = `http://127.0.0.1:${g.servers[0].address().port}/u/alice/mcp`
  const rpc = async (name, method, params, headers = {}) =>
    (await fetch(`${base}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) })).json()
  /** What a client that follows the cursor sees. */
  const list = async name => (await allTools(c => rpc(name, 'tools/list', c === undefined ? undefined : { cursor: c }))).answer.result.tools.map(t => t.name)
  return { g, rpc, list, save, store: gw.storeAt(dir, 'alice') }
}

test('a connector at "Asks you": the kept list has every page, so all its tools stay once its sign-in is sealed', async () => {
  const asks = { type: 'stdio', command: 'x', env: { KEY: '${K}' }, level: 'approval' }
  const { g, rpc, list, save, store } = await start({ asks })
  try {
    assert.deepEqual(await list('asks'), ['peek', 'poke', 'look'])
    assert.deepEqual(readCache(store, 'asks').tools.map(t => t.name), ['peek', 'poke', 'look'])
    assert.equal(readCache(store, 'asks').next, undefined)
    // Two clients read it at once: no page is kept twice.
    await Promise.all([list('asks'), list('asks')])
    assert.deepEqual(readCache(store, 'asks').tools.map(t => t.name), ['peek', 'poke', 'look'])
    save({ asks: { ...asks, sealed: { at: 'x' } } })
    const r = await rpc('asks', 'tools/list')
    assert.deepEqual(r.result.tools.map(t => t.name), ['peek', 'poke', 'look'])
    assert.equal(r.result.nextCursor, undefined)
    // Its server says the list changed: every page is read again.
    writeCache(store, 'asks', { tools: [{ name: 'old' }] })
    await gw.renewKept(store, 'asks', { call: async (_m, p) => ({ '-': page(['a'], 'x'), x: page(['b']) })[p?.cursor ?? '-'] })
    assert.deepEqual(readCache(store, 'asks').tools.map(t => t.name), ['a', 'b'])
  } finally {
    await g.close()
  }
})

test('a protected connector: a read approval runs a read-only tool of a later page', async () => {
  const { g, rpc, list, store } = await start({ priv: { type: 'stdio', command: 'x', protected: { provider: 'microsoft', email: 'a@b.example' } } })
  try {
    // Only the first page was read: the next list goes to the server again, not to the half kept one.
    assert.equal((await rpc('priv', 'tools/list')).result.nextCursor, '1')
    assert.deepEqual(await list('priv'), ['peek', 'poke', 'look'])
    assert.equal(readOnlyTool(readCache(store, 'priv'), 'look'), true)
    const grant = { 'x-taskdesk-grant': 'grant_abc123', 'x-taskdesk-grant-token': 'access-token-xyz', 'x-taskdesk-grant-mode': 'read', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    assert.equal((await rpc('priv', 'tools/call', { name: 'look', arguments: {} }, grant)).result?.content[0].text, 'ran look')
    assert.match((await rpc('priv', 'tools/call', { name: 'poke', arguments: {} }, grant)).error.message, /read only/)
    // Whole now: it answers from the kept list, in one page.
    assert.equal((await rpc('priv', 'tools/list')).result.tools.length, 3)
  } finally {
    await g.close()
  }
})
