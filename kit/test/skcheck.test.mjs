// An `sk-` key of another provider is not an OpenAI key (issue #4728). DeepSeek, Moonshot (Kimi) and LiteLLM
// virtual keys all start with `sk-`, so Check must not send them to api.openai.com or mark them refused.
// Temp HOME, file store, fake fetch: no network.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skcheck-')))
process.env.HOME = root
process.env.XDG_CONFIG_HOME = path.join(root, '.config')
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const sec = await import('../lib/secrets.mjs')
const chk = await import('../lib/secretcheck.mjs')
after(() => fs.rmSync(root, { recursive: true, force: true }))

const chars = (set, n) => Array.from({ length: n }, (_, i) => set[(i * 7) % set.length]).join('')
const hex = n => chars('0123456789abcdef', n)
const alnum = n => chars('abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ0123456789', n)

const OTHERS = {
  'DeepSeek (api.deepseek.com/anthropic)': ['CUSTOM_API_DEEPSEEK_COM_API_KEY', `sk-${hex(32)}`],
  'Moonshot Kimi (api.moonshot.ai/anthropic)': ['CUSTOM_API_MOONSHOT_AI_API_KEY', `sk-${alnum(48)}`],
  'a LiteLLM proxy virtual key': ['CUSTOM_LLM_EXAMPLE_COM_API_KEY', `sk-${alnum(22)}`],
}

test('an sk- key of another provider is not taken for an OpenAI key', () => {
  const asOpenAI = Object.entries(OTHERS)
    .filter(([, [name, value]]) => chk.checkFor('taskdesk', name, value, {})?.what === 'OpenAI')
    .map(([who]) => who)
  assert.deepEqual(asOpenAI, [])
})

test('its Check never asks OpenAI and never marks the key refused', async () => {
  const wrong = []
  for (const [who, [name, value]] of Object.entries(OTHERS)) {
    sec.setItem('taskdesk', name, value)
    assert.equal(chk.hasCheck('taskdesk', name), false, `${who} has no automatic check`)
    const asked = []
    const f = async url => {
      asked.push(new URL(url).hostname)
      return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), { status: 401 })
    }
    const r = await chk.checkSecret('taskdesk', name, { f })
    if (asked.length > 0 || r.ok !== null) wrong.push(`${who}: asked ${asked.join(', ')}; ok=${r.ok} ${r.detail}`)
  }
  assert.deepEqual(wrong, [])
})

test('OpenAI keys keep their check', () => {
  const what = v => chk.checkFor('taskdesk', 'OPENAI_API_KEY', v, {})?.what ?? null
  assert.equal(what(`sk-proj-${alnum(40)}`), 'OpenAI')
  assert.equal(what(`sk-svcacct-${alnum(40)}`), 'OpenAI')
  assert.equal(what(`sk-admin-${alnum(40)}`), 'OpenAI')
  assert.equal(what(`sk-${alnum(20)}T3BlbkFJ${alnum(20)}`), 'OpenAI')
})
