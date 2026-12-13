// The connector directory fetch (lib/catalog.mjs `directory`): pages are collected once each, even when the
// directory changes while paging or a cursor repeats. HOME is a temp folder so the cache stays in the test.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-catalog-'))
process.env.HOME = dir
process.env.USERPROFILE = dir
const { directory } = await import('../lib/catalog.mjs')

const srv = (name, title) => ({ server: { name, title, description: `${title} desc`, remotes: [{ type: 'streamable-http', url: `https://${name.split('/')[0]}.example.com/mcp` }] }, _meta: {} })
const page = (servers, nextCursor) => Response.json({ servers, metadata: nextCursor ? { nextCursor } : {} })

test('directory: a server shown on two pages (the directory moved while paging) appears once', async () => {
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    const cursor = new URL(String(url)).searchParams.get('cursor')
    return cursor
      ? page([srv('com.beta/beta-server', 'Beta'), srv('com.gamma/gamma-server', 'Gamma')])
      : page([srv('com.alpha/alpha-server', 'Alpha'), srv('com.beta/beta-server', 'Beta')], 'p2')
  }
  try {
    const entries = await directory({ refresh: true })
    assert.deepEqual(entries.map((e) => e.registryName), ['com.alpha/alpha-server', 'com.beta/beta-server', 'com.gamma/gamma-server'])
  } finally {
    globalThis.fetch = real
  }
})

test('directory: a repeating cursor stops instead of collecting the same page 50 times', async () => {
  const real = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => (calls++, page([srv('com.alpha/alpha-server', 'Alpha')], 'forever'))
  try {
    const entries = await directory({ refresh: true })
    assert.equal(calls, 2)
    assert.deepEqual(entries.map((e) => e.registryName), ['com.alpha/alpha-server'])
  } finally {
    globalThis.fetch = real
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
