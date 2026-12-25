// taskdesk rename <imported connector> --account <name> (lib/connectors.mjs accountRename): an MCP server imported from
// ~/.claude.json keeps its name, which may hold underscores or dots, so the service part is slugged before it becomes
// half of the new name. Without that, renameConnector refused every rename of an imported connector (#7165 review).
// HOME / TASKDESK_KIT_HOME are temp folders, keys in a file.
// Run: node --test test/connector-rename-imported.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckrename-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { accountRename, NAME_RULE, saveConnectors } = await import('../lib/connectors.mjs')

test('an imported connector is renamed to a name a new connector may have', async () => {
  saveConnectors({ brave_search: { source: 'import', type: 'http', url: 'https://mcp.example.com/mcp' } })
  const renamed = accountRename('brave_search', 'work')
  assert.equal(renamed, 'brave-search-work')
  // renameConnector holds the new name to NAME_RULE; before the fix this name was brave_search-work and it was refused.
  assert.ok(NAME_RULE.test(renamed), `${renamed} is a name renameConnector accepts`)
  assert.ok(!NAME_RULE.test('brave_search-work'), 'the name it produced before was not one')
  // Back to the plain service name: no account, and still a name a new connector may have.
  saveConnectors({ 'brave-search-work': { source: 'import', type: 'http', url: 'https://mcp.example.com/mcp', account: 'work' } })
  assert.equal(accountRename('brave-search-work', ''), 'brave-search')
})

test('a dotted imported name is slugged the same way', async () => {
  saveConnectors({ 'postgres.local': { source: 'import', type: 'http', url: 'https://mcp.example.com/pg' } })
  assert.equal(accountRename('postgres.local', 'staging'), 'postgres-local-staging')
})

test('a name a new connector may already have is left alone', async () => {
  saveConnectors({ linear: { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp' } })
  assert.equal(accountRename('linear', 'work'), 'linear-work')
  assert.equal(accountRename('linear', ''), 'linear')
})
