import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import readline from 'node:readline'
import { Readable } from 'node:stream'
import { jsonText } from '../lib/jsontext.mjs'

test('jsonText: one line per message, also with U+2028 and U+2029 in it, however the bytes are cut', async () => {
  const said = [{ t: 'a\u2028b\u2029c' }, { t: 'ü 😀' }]
  const bytes = Buffer.from(said.map(m => JSON.stringify(m)).join('\n'))
  const got = []
  for await (const line of readline.createInterface({ input: jsonText(Readable.from([...bytes].map(b => Buffer.from([b])))) })) got.push(JSON.parse(line))
  assert.deepEqual(got, said)
})

test('jsonText: an input that fails fails its reader too, one that is only closed early does not', async () => {
  const read = async input => { for await (const _ of readline.createInterface({ input: jsonText(input) })); }
  await assert.rejects(read(new Readable({ read() { this.destroy(new Error('broken')) } })), /broken/)
  const closed = new Readable({ read() {} })
  const out = jsonText(closed)
  closed.destroy()
  await once(closed, 'close')
  assert.equal(out.errored, null)
})
