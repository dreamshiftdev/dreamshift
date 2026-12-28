// The connector gateway (lib/gateway.mjs): what a local connector asks the person during a call (elicitation) goes to the
// client of that call, on the call's own answer, and the client's POST brings the answer back. Nobody else can give it.
// Real HTTP on 127.0.0.1, a fake stdio MCP server, and the MCP SDK's client as the session.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckgw-ask-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const gw = await import('../lib/gateway.mjs')
const { until } = await import('../../server/testuntil.ts')

const TOKEN = 'gw-test-token-0123456789'
// A tool `drop` that asks first; with `both` it waits for a second call, with `gives_up` it stops waiting at once. `log`:
// what it got back.
const log = path.join(root, 'log')
const fake = path.join(root, 'asks-mcp.mjs')
fs.writeFileSync(
  fake,
  `import fs from 'node:fs'
import readline from 'node:readline'
const out = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
let held = []
const asked = new Map()
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: JSON.stringify(m.params.capabilities.elicitation), version: '1' } } })
  if (m.method === 'tools/call') {
    const { both, gives_up } = m.params.arguments
    held.push(m.id)
    if (held.length < (both ? 2 : 1)) return
    for (const id of held.splice(0)) {
      asked.set(7000 + asked.size, id)
      out({ id: 7000 + asked.size - 1, method: 'elicitation/create', params: { message: 'Sure?', requestedSchema: { type: 'object', properties: {} } } })
      if (gives_up) out({ method: 'notifications/cancelled', params: { requestId: 7000 + asked.size - 1 } })
    }
  }
  if (!m.method && asked.has(m.id)) {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.result ?? m.error) + '\\n')
    out({ id: asked.get(m.id), result: { content: [{ type: 'text', text: m.result?.action ?? m.error.message }] } })
  }
})
`,
)
async function start() {
  const dir = fs.mkdtempSync(path.join(root, 'own-'))
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors: { db: { type: 'stdio', command: 'x' } } }))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: TOKEN } }))
  const g = gw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir }, log: () => {}, runCommand: () => [process.execPath, fake] })
  await new Promise(r => (g.servers[0].listening ? r() : g.servers[0].once('listening', r)))
  return { g, url: `http://127.0.0.1:${g.servers[0].address().port}/u/alice/mcp/db` }
}
const headers = { authorization: `Bearer ${TOKEN}` }
/** A session that answers with `onAsk` (none: it does not take questions). */
async function session(url, onAsk) {
  const c = new Client({ name: 't', version: '1' }, { capabilities: onAsk ? { elicitation: {} } : {} })
  if (onAsk) c.setRequestHandler(ElicitRequestSchema, (r, extra) => onAsk(r.params, extra))
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
  return c
}
const drop = async (c, args = {}, opts) => (await c.callTool({ name: 'drop', arguments: args }, undefined, opts)).content[0].text
const post = (url, body, accept = 'application/json, text/event-stream') => fetch(url, { method: 'POST', headers: { ...headers, accept, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const call = (id, args = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'drop', arguments: args } })

test('a question goes to the client of the call, and its answer to the connector', async () => {
  const { g, url } = await start()
  const open = []
  try {
    const seen = []
    const yes = await session(url, p => (seen.push(p.message), { action: 'accept', content: {} }))
    const no = await session(url, () => ({ action: 'decline' }))
    const none = await session(url)
    open.push(yes, no, none)
    assert.equal(yes.getServerVersion().name, '{"form":{},"url":{}}', 'the connector knows that it may ask')
    assert.equal(await drop(yes), 'accept')
    assert.deepEqual(seen, ['Sure?'])
    assert.equal(await drop(no), 'decline')
    assert.match(await drop(none), /not found/i, 'a client that takes no questions: no yes')
    const plain = await post(url, call(5), 'application/json')
    assert.match(plain.headers.get('content-type'), /application\/json/)
    assert.equal((await plain.json()).result.content[0].text, 'nobody can answer here')
  } finally {
    await Promise.all(open.map(c => c.close()))
    g.close()
  }
})

test('with several calls in one process nobody is asked, as the connector does not say whose question it is; from then on each has its own', async () => {
  const { g, url } = await start()
  let asked = 0
  let answerA
  const a = await session(url, () => (asked++, new Promise(r => (answerA = r))))
  const b = await session(url, () => (asked++, { action: 'accept' }))
  try {
    for (const text of await Promise.all([drop(a, { both: true }), drop(b, { both: true })])) assert.match(text, /nobody was asked/)
    assert.equal(asked, 0)
    const first = drop(a)
    await until("a's question", () => answerA)
    assert.equal(await drop(b), 'accept', "b is asked while a's question waits")
    answerA({ action: 'decline' })
    assert.equal(await first, 'decline')
  } finally {
    await Promise.all([a.close(), b.close()])
    g.close()
  }
})

test("only the call's own client can answer: the question's id is not the connector's and not to guess", async () => {
  const { g, url } = await start()
  const r = await post(url, call(1))
  try {
    assert.match(r.headers.get('content-type'), /^text\/event-stream/)
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
    const next = async () => JSON.parse((await reader.read()).value.split('data: ')[1])
    const q = await next()
    assert.match(q.id, /^ask-[0-9a-f-]{36}$/)
    fs.rmSync(log, { force: true })
    await post(url, { jsonrpc: '2.0', id: 7000, result: { action: 'accept' } })
    assert.equal(fs.existsSync(log), false, "the connector's own id answers nothing")
    assert.equal((await post(url, { jsonrpc: '2.0', id: q.id, result: { action: 'decline' } })).status, 202)
    assert.equal((await next()).result.content[0].text, 'decline')
  } finally {
    g.close()
  }
})

test('either side that stops waiting ends the question', async () => {
  const { g, url } = await start()
  let signal
  const c = await session(url, (_p, extra) => ((signal = extra.signal), new Promise(() => {})))
  try {
    assert.equal(await drop(c, { gives_up: true }), 'cancel', 'the connector gave up')
    await until('the client hears it', () => signal?.aborted)
    fs.rmSync(log, { force: true })
    const ac = new AbortController()
    signal = undefined
    const gone = fetch(url, { method: 'POST', headers: { ...headers, accept: 'text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify(call(9)), signal: ac.signal })
    await gone
    ac.abort()
    await until('the connector gets no yes from a client that left', () => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('{"action":"cancel"}'))
  } finally {
    await c.close()
    g.close()
  }
})
