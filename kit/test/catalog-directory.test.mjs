// The connector directory cache (lib/catalog.mjs directory): a fresh cache is served
// without asking the network; when the network fails or answers empty, the last list is kept.
// HOME is a temp folder (seeded through the exported cache path), fetch is stubbed.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckcatalog-')))
process.env.HOME = root
const { directory, directoryCachePath } = await import('../lib/catalog.mjs')

const cached = { id: 'cached-one' }
const seed = fetchedAt => {
  fs.mkdirSync(path.dirname(directoryCachePath), { recursive: true })
  fs.writeFileSync(directoryCachePath, JSON.stringify({ fetchedAt, entries: [cached] }))
}
let calls = 0
let fetchImpl = async () => { throw new Error('network down') }
globalThis.fetch = async (...args) => { calls++; return fetchImpl(...args) }

test('directory: a fresh cache is served without asking the network', async () => {
  seed(Date.now())
  calls = 0
  assert.deepEqual(await directory(), [cached])
  assert.equal(calls, 0)
  seed(Date.now())
  calls = 0
  assert.deepEqual(await directory({ refresh: true }), [cached])
  assert.equal(calls, 1, 'refresh asks anyway, then falls back to the cache')
})

test('directory: an expired cache falls back to the last list', async () => {
  seed(0)
  calls = 0
  assert.deepEqual(await directory(), [cached])
  assert.equal(calls, 1)
  fetchImpl = async () => ({ ok: true, json: async () => ({ servers: [], metadata: {} }) })
  seed(0)
  assert.deepEqual(await directory(), [cached], 'an empty answer is an outage, not an empty directory')
  fetchImpl = async () => { throw new Error('network down') }
  fs.rmSync(directoryCachePath)
  assert.deepEqual(await directory(), [], 'no cache and no network: empty')
})

test('directory: an expired cache with a good answer maps the entry', async () => {
  fetchImpl = async () => ({ ok: true, json: async () => ({ servers: [{ server: { name: 'com.acme/mcp', title: 'Acme', description: 'd', remotes: [{ type: 'streamable-http', url: 'https://acme.example/mcp' }] }, _meta: {} }], metadata: {} }) })
  seed(0)
  assert.deepEqual(await directory(), [{ id: 'acme', title: 'Acme', registryName: 'com.acme/mcp', description: 'd', url: 'https://acme.example/mcp', transport: 'http', headers: [], tools: null, trust: 'anthropic', vendor: null }])
})
