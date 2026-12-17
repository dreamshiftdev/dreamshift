// A file the kit writes back is read strictly: a missing file is empty, a file that does not parse is an error, never
// an empty file to write over (#4495 config.json, #4459 the key store). Before this, one trailing comma in
// ~/.config/taskdesk/config.json turned `taskdesk setup` into a silent wipe (profiles, strict mode, keepPluginServers,
// leftovers, chromeProfiles gone, exit 0), and a trailing comma in secrets.json made the next `secret set` drop every
// other key.
// Run: node --test kit/test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'taskdesk')

/** A fresh HOME with its own kit folder, so the real ~/.config/taskdesk is never touched. */
function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdown-')))
  const kit = path.join(home, 'kit')
  fs.mkdirSync(kit, { recursive: true })
  return { home, kit }
}
const run = ({ home, kit }, args, input) =>
  spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8',
    input,
    env: { ...process.env, HOME: home, TASKDESK_KIT_HOME: kit, TASKDESK_KIT_SECRETS: 'file', TASKDESK_KIT_UPDATE: '' },
  })
const read = (f) => fs.readFileSync(f, 'utf8')

test('setup leaves a config.json that is not valid JSON as it is, and says where', () => {
  const box = sandbox()
  const config = path.join(box.kit, 'config.json')
  const broken = '{\n  "profiles": ["team"],\n  "strict": true,\n}\n'
  fs.writeFileSync(config, broken)

  const r = run(box, ['setup'])

  assert.notEqual(r.status, 0, 'setup should fail rather than report success')
  assert.match(r.stdout + r.stderr, /config\.json is not valid JSON \(line 4\), so Taskdesk left it as it is/)
  assert.equal(read(config), broken, 'the file must be byte-for-byte what the person wrote')
})

test('setup still writes a config.json it can read, and keeps every choice in it', () => {
  const box = sandbox()
  const config = path.join(box.kit, 'config.json')
  fs.writeFileSync(config, JSON.stringify({ profiles: ['team'], chromeProfiles: ['Work'], keepPluginServers: ['plugin:vercel:vercel'], leftovers: { keep: true } }))

  const r = run(box, ['setup'])

  assert.equal(r.status, 0, r.stdout + r.stderr)
  const after = JSON.parse(read(config))
  assert.deepEqual(after.profiles, ['team'])
  assert.deepEqual(after.chromeProfiles, ['Work'])
  assert.deepEqual(after.keepPluginServers, ['plugin:vercel:vercel'])
  assert.deepEqual(after.leftovers, { keep: true })
})

test('the key store is not overwritten when secrets.json is not valid JSON', () => {
  const box = sandbox()
  const store = path.join(box.kit, 'secrets.json')
  const first = run(box, ['secret', 'set', 'alpha', '--service', 'acme', '--stdin'], 'one\n')
  assert.equal(first.status, 0, first.stdout + first.stderr)
  const before = read(store)
  const broken = before.replace(/\}\s*$/, ',\n}')
  fs.writeFileSync(store, broken)

  const second = run(box, ['secret', 'set', 'beta', '--service', 'acme', '--stdin'], 'two\n')

  assert.notEqual(second.status, 0, 'storing a key into an unreadable store must fail')
  assert.match(second.stdout + second.stderr, /secrets\.json is not valid JSON.*left it as it is/)
  assert.equal(read(store), broken, 'the other keys must still be there, in the file as the person left it')
})

test('the key store round-trips: a second key keeps the first', () => {
  const box = sandbox()
  const store = path.join(box.kit, 'secrets.json')
  assert.equal(run(box, ['secret', 'set', 'alpha', '--service', 'acme', '--stdin'], 'one\n').status, 0)
  assert.equal(run(box, ['secret', 'set', 'beta', '--service', 'acme', '--stdin'], 'two\n').status, 0)

  assert.deepEqual(JSON.parse(read(store)).acme, { alpha: 'one', beta: 'two' })
})

test('secrets-meta.json that is not valid JSON is left alone as well', () => {
  const box = sandbox()
  const meta = path.join(box.kit, 'secrets-meta.json')
  assert.equal(run(box, ['secret', 'set', 'alpha', '--service', 'acme', '--stdin'], 'one\n').status, 0)
  const broken = '{"acme": {"alpha": {"updatedAt": "2026-12-17T00:00:00.000Z"},}\n}'
  fs.writeFileSync(meta, broken)

  const r = run(box, ['secret', 'set', 'beta', '--service', 'acme', '--stdin'], 'two\n')

  assert.notEqual(r.status, 0)
  assert.match(r.stdout + r.stderr, /secrets-meta\.json is not valid JSON/)
  assert.equal(read(meta), broken)
})

test('a missing file is still empty, not an error', () => {
  const box = sandbox()
  const r = run(box, ['setup'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(JSON.parse(read(path.join(box.kit, 'config.json'))).profiles, [])
})
