// An MCP list in pages (lib/listpages.mjs): one answer without a cursor, never kept when a page is missing (#7171).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allPages } from '../lib/listpages.mjs'

const page = (names, nextCursor) => ({ result: { tools: names.map(name => ({ name })), ...(nextCursor === undefined ? {} : { nextCursor }) } })
const names = r => r.answer.result.tools.map(t => t.name)

test('allPages: every page in order as one answer without a cursor; a page missing or no end is not whole', async () => {
  const by = { '-': page(['a', 'b'], 'x'), x: page(['c'], 'y'), y: page(['d']) }
  const asked = []
  const all = await allPages('tools/list', async c => (asked.push(c), by[c ?? '-']))
  assert.deepEqual([names(all), all.whole, all.answer.result.nextCursor, asked], [['a', 'b', 'c', 'd'], true, undefined, [undefined, 'x', 'y']])
  const half = await allPages('tools/list', async c => (c ? Promise.reject(new Error('Invalid cursor')) : page(['a'], 'x')))
  assert.deepEqual([names(half), half.whole], [['a'], false])
  let n = 0
  const endless = await allPages('tools/list', async () => page([`t${++n}`], `c${n}`))
  assert.deepEqual([n, endless.whole], [100, false])
  // An empty cursor ends the list; one named again is asked once and ends a list that is not whole.
  assert.deepEqual(names(await allPages('tools/list', async () => page(['only'], ''))), ['only'])
  let again = 0
  const round = await allPages('tools/list', async () => (again++, page(['only'], 'same')))
  assert.deepEqual([names(round), round.whole, again], [['only', 'only'], false, 2])
  assert.deepEqual(await allPages('prompts/list', async () => ({ error: { message: 'nope' } })), { answer: { error: { message: 'nope' } }, whole: false })
})
