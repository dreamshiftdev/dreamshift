// private-scan (lib/privatescan.mjs, hooks/private-scan.mjs): what it finds and what it lets through.
// The fake values are put together at run time, so this file itself stays clean for the scanner.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { check, published } from '../hooks/private-scan.mjs'
import * as scanner from '../lib/privatescan.mjs'
import { candidates, cleanMessage, denyLine, harmlessIp, loadConfig, mask, parseDenylist, parseDiff, scanDiff, scanText } from '../lib/privatescan.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI = path.join(KIT, 'lib', 'privatescan.mjs')
const j = (...p) => p.join('')
const FAKE_TS_IP = j('100.', '71.23.45')
const FAKE_PUBLIC_IP = j('84.', '17.201.9')
const STAFF_DOMAIN = j('acme', '-staff.de')
const STAFF_EMAIL = j('jane.doe', '@', STAFF_DOMAIN)
const PHONE = j('+49 89 ', '2190 4471')
const SLACK = j('U0', '7ABCD12EF')
const TEAM_ID = j('Q7X2', 'K9LM4P')
const KEY = j('-----BEGIN ', 'OPENSSH PRIVATE KEY-----')
const TAILNET = j('box.tail9f3e2a', '.ts', '.net')

const config = loadConfig(path.resolve(KIT, '..')) // the repo's own .private-scan.json
const deny = parseDenylist([denyLine(STAFF_DOMAIN, 'company'), denyLine('td-zed', 'linux-user'), denyLine('Zed Quorn', 'person')].join('\n'))
const rules = (text, extra = {}) => scanText(text, { config, deny, ...extra }).map(f => f.rule)

test('finds a Tailscale address, a public address and a tailnet name', () => {
  assert.deepEqual(rules(`connect to ${FAKE_TS_IP}:5270`), ['tailscale-ip'])
  assert.deepEqual(rules(`host ${FAKE_PUBLIC_IP}`), ['public-ip'])
  assert.deepEqual(rules(`https://${TAILNET}/x`), ['tailnet-name'])
})

test('finds a staff email at a denylisted domain (generic rule and private denylist)', () => {
  const r = rules(`mail ${STAFF_EMAIL} today`)
  assert.ok(r.includes('email'))
  assert.ok(r.includes('private-denylist'))
})

test('finds a real-looking phone number, Slack ID, Apple Team ID, key block and token', () => {
  assert.deepEqual(rules(`Ruf an: ${PHONE}`), ['phone'])
  assert.deepEqual(rules(`"slackUser": "${SLACK}"`), ['slack-id'])
  assert.deepEqual(rules(`DEVELOPMENT_TEAM: ${TEAM_ID}`), ['apple-team-id'])
  assert.deepEqual(rules(KEY), ['private-key'])
  assert.deepEqual(rules(`token ${j('ghp', '_')}${'a1B2'.repeat(9)}`), ['token'])
})

test('lets placeholders and public addresses through', () => {
  for (const ok of [
    'write to alice@example.com or bob@example.org',
    'git@github.com:owner/repo.git and 12345+bot@users.noreply.github.com',
    'Report it to security@dreamshift.dev',
    'tailscale ip 100.64.0.5, DNS 100.100.100.100',
    'docs at 192.0.2.10, 198.51.100.7 and 203.0.113.9; dns 1.1.1.1; local 127.0.0.1 and 10.0.0.2',
    'https://host.tailXXXX.ts.net and box.tailnet.ts.net',
    'Call +1 555 0100',
    'icon@2x.png',
    'version 1.2.3, node 22.18.0',
    'Linux user td-alice',
  ]) assert.deepEqual(rules(ok), [], ok)
})

test('an inline allow comment skips the line; the repo file allows generic values only', () => {
  assert.deepEqual(rules(`${FAKE_TS_IP} // private-scan: allow test fixture`), [])
  assert.deepEqual(rules(`${FAKE_TS_IP} // private-scan: allow`), ['tailscale-ip']) // a reason is required
  const cfg = { ...config, allowRes: [v => v === STAFF_EMAIL] }
  assert.deepEqual(scanText(STAFF_EMAIL, { config: cfg, deny }).map(f => f.rule), ['private-denylist'])
})

test('the denylist holds only hashes and matches parts of tokens and word pairs', () => {
  assert.ok(!denyLine(STAFF_DOMAIN).includes('acme'))
  assert.ok(candidates('/home/td-zed/Source').has('td-zed'))
  assert.ok(candidates('svc@td-zed').has('td-zed'))
  assert.ok(candidates(`a.b.${STAFF_DOMAIN}`).has(STAFF_DOMAIN))
  assert.deepEqual(rules('ssh td-zed@server'), ['private-denylist'])
  assert.deepEqual(rules('Thanks, Zed Quorn!'), ['private-denylist'])
  assert.deepEqual(rules('Zed alone is fine'), [])
  assert.deepEqual(rules(j('x ', 'zzz-unknown')), [])
})

test('the denylist matches names with accents and names of up to three words', () => {
  const NAME = j('Zoë ', 'Quornström')
  const DOMAIN = j('quornström', '-gmbh.de')
  const d = parseDenylist([denyLine(NAME, 'person'), denyLine(DOMAIN, 'company'), denyLine('Anna Maria Quorn', 'person'), denyLine('Jürgen', 'person')].join('\n'))
  const r = text => scanText(text, { config, deny: d }).map(f => f.rule)
  assert.deepEqual(r(`Thanks, ${NAME}!`), ['private-denylist'])
  assert.deepEqual(r(`Thanks, ${NAME.toUpperCase()}!`), ['private-denylist'])
  assert.deepEqual(r(`Thanks, ${NAME.normalize('NFD')}!`), ['private-denylist']) // "e" + combining accent, as macOS file names have it
  assert.deepEqual(r(`see https://${DOMAIN}/x`), ['private-denylist'])
  assert.deepEqual(r('Signed: Anna  Maria Quorn'), ['private-denylist'])
  assert.deepEqual(r('Hallo Jürgen,'), ['private-denylist'])
  assert.deepEqual(r('Zoë alone is fine, so is Anna Maria'), [])
})

test('a diff of a file whose name git quotes is read under its real name', () => {
  // git writes docs/café.md as "b/docs/caf\303\251.md" (core.quotePath).
  const diff = ['diff --git "a/docs/caf\\303\\251.md" "b/docs/caf\\303\\251.md"', '--- /dev/null', '+++ "b/docs/caf\\303\\251.md"', '@@ -0,0 +1 @@', `+mail ${STAFF_EMAIL}`].join('\n')
  assert.deepEqual([...parseDiff(diff).keys()], ['docs/café.md'])
  const tab = ['diff --git "a/a\\tb.txt" "b/a\\tb.txt"', '+++ "b/a\\tb.txt"', '@@ -0,0 +1 @@', '+x'].join('\n')
  assert.deepEqual([...parseDiff(tab).keys()], ['a\tb.txt'])
  assert.deepEqual(scanDiff(diff, { config: { ...config, ignore: ['docs/**'] }, deny: null }), [])
  // An added line that starts with "++ " is a line, not a new file.
  const plus = ['diff --git a/x.md b/x.md', '+++ b/x.md', '@@ -0,0 +1,2 @@', '+++ not a header', '+two'].join('\n')
  assert.deepEqual([...parseDiff(plus).keys()], ['x.md'])
  assert.deepEqual([...parseDiff(plus).get('x.md').values()], ['++ not a header', 'two'])
})

test('a diff is checked on its added lines only', () => {
  const diff = [
    'diff --git a/x.ts b/x.ts',
    '--- a/x.ts',
    '+++ b/x.ts',
    '@@ -3,1 +3,2 @@',
    `-old ${FAKE_TS_IP}`,
    '+const a = 1',
    `+const ip = '${FAKE_TS_IP}'`,
  ].join('\n')
  assert.deepEqual([...parseDiff(diff).get('x.ts').keys()], [3, 4])
  const f = scanDiff(diff, { config, deny })
  assert.equal(f.length, 1)
  assert.equal(f[0].where, 'x.ts')
  assert.equal(f[0].line, 4)
})

// A throwaway repo that opts in with a .private-scan.json.
function repo(optIn = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pscan-'))
  execFileSync('git', ['init', '-q', dir])
  if (optIn) fs.writeFileSync(path.join(dir, '.private-scan.json'), '{"tree":"warn"}\n')
  return dir
}
const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd })

test('the Claude hook checks commit messages, PR texts and branch names in opted-in repos', () => {
  const dir = repo()
  const env = { TASKDESK_PRIVATE_DENYLIST: path.join(dir, 'none.txt') }
  assert.ok(check(bash(`git commit -m "Fix login for ${STAFF_EMAIL}"`, dir), env).length)
  assert.ok(check(bash(`git commit -am "Fix login for ${STAFF_EMAIL}"`, dir), env).length)
  assert.ok(check(bash(`git commit -m "$(cat <<'EOF'\nFix\n\nseen on ${FAKE_TS_IP}\nEOF\n)"`, dir), env).length)
  assert.ok(check(bash(`gh pr create --title "Fix" --body "Call ${PHONE}"`, dir), env).length)
  const dl = path.join(dir, 'deny.txt')
  fs.writeFileSync(dl, `${denyLine('td-zed')}\n`)
  assert.ok(check(bash('git checkout -b td-zed/fix', dir), { TASKDESK_PRIVATE_DENYLIST: dl }).length)
  assert.ok(check(bash('git push -u origin td-zed-fix', dir), { TASKDESK_PRIVATE_DENYLIST: dl }).length)
  // The command's own paths are not published: only the message counts.
  assert.deepEqual(check(bash(`cd /home/td-zed/x && git commit -m "Fix login for alice@example.com"`, dir), { TASKDESK_PRIVATE_DENYLIST: dl }), [])
  assert.deepEqual(check(bash('git status && git log -1', dir), env), [])
  // A repo without .private-scan.json is not checked.
  assert.deepEqual(check(bash(`git commit -m "${STAFF_EMAIL}"`, repo(false)), env), [])
})

test('published() reads the parts a command publishes', () => {
  const p = published(`git -C sub commit -m 'one' --message="two" && gh pr edit 3 -t T --body-file - -H me:feat-x && git switch -c b1 && git push origin HEAD:b2`, '/tmp')
  assert.deepEqual(p.texts.map(t => t.text), ['one', 'two', 'T'])
  assert.deepEqual(p.branches, ['feat-x', 'b1', 'b2'])
})

test('CLI: staged diff, commit message and deny-add', () => {
  const dir = repo()
  const dl = path.join(dir, 'deny.txt')
  const env = { ...process.env, TASKDESK_PRIVATE_DENYLIST: dl }
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env, input, encoding: 'utf8' })
  assert.equal(run(['deny-add', '--label=company'], `${STAFF_DOMAIN}\n`).status, 0)
  assert.ok(!fs.readFileSync(dl, 'utf8').includes('acme'))
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello alice@example.com\n')
  execFileSync('git', ['add', 'a.txt'], { cwd: dir })
  assert.equal(run(['staged']).status, 0)
  fs.writeFileSync(path.join(dir, 'b.txt'), `see ${j('ops', '@', STAFF_DOMAIN)}\n`)
  execFileSync('git', ['add', 'b.txt'], { cwd: dir })
  const r = run(['staged'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /b\.txt:1:.*private denylist \(company\)/)
  assert.match(r.stderr, /private-scan: allow/)
  assert.doesNotMatch(r.stderr, /no-verify/)
  const msg = path.join(dir, 'MSG')
  fs.writeFileSync(msg, `Fix\n\n# ${FAKE_TS_IP} in a comment line is ignored\n`)
  assert.equal(run(['msg', msg]).status, 0)
  fs.writeFileSync(msg, `Fix for ${FAKE_TS_IP}\n`)
  assert.equal(run(['msg', msg]).status, 1)
})

test('a Signed-off-by trailer is not scanned: it names the author git records anyway', () => {
  const msg = 'Fix the thing\n\nSigned-off-by: Alice Example <alice@corp-mail.test>\n'
  assert.equal(cleanMessage(msg).includes('alice@'), false)
  assert.ok(cleanMessage('Mail alice@corp-mail.test about it').includes('alice@'))
})

test('a Co-authored-by trailer is not scanned either: a squash merge adds one per author', () => {
  const msg = 'Fix the thing (#1)\n\nCo-authored-by: Alice Example <alice@corp-mail.test>\n'
  assert.equal(cleanMessage(msg).includes('alice@'), false)
})

test('CLI ci: a commit message line that starts with "#" is scanned, it is part of the commit', () => {
  const dir = repo()
  const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8' }).trim()
  g('commit', '-q', '--allow-empty', '-m', 'base')
  const base = g('rev-parse', 'HEAD')
  g('commit', '-q', '--allow-empty', '-m', 'Fix', '-m', `# Seen at ${FAKE_TS_IP}`)
  const env = { ...process.env, TASKDESK_PRIVATE_DENYLIST: path.join(dir, 'none.txt'), BASE_SHA: base, HEAD_SHA: g('rev-parse', 'HEAD') }
  const r = spawnSync(process.execPath, [CLI, 'ci'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /commit messages: 1 finding/)
})

test('CLI staged: a merge reports only lines new against both parents', () => {
  const dir = repo()
  const env = { ...process.env, TASKDESK_PRIVATE_DENYLIST: path.join(dir, 'none.txt') }
  const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8' })
  const run = () => spawnSync(process.execPath, [CLI, 'staged'], { cwd: dir, env, encoding: 'utf8' })
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
  g('add', '-A'); g('commit', '-q', '-m', 'base'); g('branch', '-M', 'main')
  g('checkout', '-q', '-b', 'feature')
  fs.writeFileSync(path.join(dir, 'b.txt'), 'feature\n')
  g('add', '-A'); g('commit', '-q', '-m', 'feature')
  g('checkout', '-q', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), `one\nmail ${STAFF_EMAIL}\n`)
  g('add', '-A'); g('commit', '-q', '-m', 'main has a finding')
  g('checkout', '-q', 'feature')
  g('merge', '--no-commit', '--no-ff', 'main')
  assert.equal(run().status, 0, 'the line came from main')
  fs.writeFileSync(path.join(dir, 'c.txt'), `new ${STAFF_EMAIL}\n`)
  g('add', 'c.txt')
  const r = run()
  assert.equal(r.status, 1)
  assert.match(r.stderr, /c\.txt:1/)
  assert.doesNotMatch(r.stderr, /a\.txt/)
})

test('harmlessIp: private, special and well-known addresses are harmless', () => {
  for (const ip of ['10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.1', '127.0.0.1', '169.254.1.1', '192.0.2.1', '198.51.100.9', '203.0.113.7', '192.0.0.1', '192.0.0.170', '192.31.196.1', '192.52.193.1', '192.175.48.1', '198.18.0.1', '198.19.0.1', '224.0.0.1', '255.255.255.255', '8.8.8.8', '1.1.1.1', '8.8.4.4'])
    assert.equal(harmlessIp(ip), true, ip)
})

test('harmlessIp: public addresses and the CGNAT range are not', () => {
  // Joined at run time, like FAKE_PUBLIC_IP above, so this file stays clean for the scanner.
  for (const ip of [j('172.', '15.0.1'), j('172.', '32.0.1'), j('198.', '20.0.1'), j('223.', '0.0.1'), j('100.', '63.0.1'), j('100.', '64.0.1'), j('100.', '127.0.1'), j('100.', '128.0.1'), j('192.', '0.1.1'), j('192.', '31.197.1'), j('192.', '52.194.1'), j('192.', '175.49.1'), j('1.', '2.3.4')])
    assert.equal(harmlessIp(ip), false, ip)
})

test('mask: short values hide fully, longer ones keep two characters', () => {
  assert.equal(mask(''), '****')
  assert.equal(mask('abcd'), '****')
  assert.equal(mask('abcde'), 'ab***')
  assert.equal(mask('abcdefghij'), 'ab********')
  assert.equal(mask('abcdefghijklmno'), 'ab********')
})

// ---- wallet secrets: fake keys made from random bytes at run time ----------------------------------
const WORDS = fs.readFileSync(path.join(KIT, 'lib', 'bip39-english.txt'), 'utf8').split('\n').filter(Boolean)
const { createHash, randomBytes } = await import('node:crypto')
const bitsOf = buf => [...buf].map(b => b.toString(2).padStart(8, '0')).join('')
/** A seed phrase with a valid checksum, as a wallet makes it. */
const mnemonic = (n = 12) => {
  const ent = randomBytes((n * 11 - n / 3) / 8)
  const bits = bitsOf(ent) + bitsOf(createHash('sha256').update(ent).digest()).slice(0, n / 3)
  return bits.match(/.{11}/g).map(b => WORDS[parseInt(b, 2)])
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const base58 = buf => {
  let n = BigInt('0x' + buf.toString('hex'))
  let s = ''
  while (n > 0n) (s = B58[Number(n % 58n)] + s), (n /= 58n)
  return s
}

test('finds a wallet seed phrase with a valid checksum, written the usual ways', () => {
  for (const n of [12, 24]) {
    const w = mnemonic(n)
    assert.deepEqual(rules(`MNEMONIC="${w.join(' ')}"`), ['seed-phrase'])
    assert.deepEqual(rules(w.map((x, i) => `${i + 1}. ${x}`).join(' ')), ['seed-phrase'])
  }
})

test('lets through BIP39 words whose checksum is wrong, and lowercase prose', () => {
  const w = mnemonic(12)
  const bad = [...w.slice(0, 11), w[11] === 'zoo' ? 'zone' : 'zoo']
  // One in 16 wrong last words still happens to pass the 4-bit checksum, so check that the rule follows it.
  const { validMnemonic } = scanner
  assert.equal(rules(bad.join(' ')).length, validMnemonic(bad) ? 1 : 0)
  assert.deepEqual(rules('this line has more than twelve plain lowercase words and none of them is a seed phrase at all'), [])
  assert.deepEqual(rules(Array(12).fill('abandon').join(' ')), []) // all-zero entropy: the textbook example
})

test('finds a Solana keypair array, and a hex or base58 private key on a line that names one', () => {
  const kp = [...randomBytes(64)]
  assert.deepEqual(rules(`[${kp.join(',')}]`), ['wallet-key'])
  const hex = randomBytes(32).toString('hex')
  assert.deepEqual(rules(`PRIVATE_KEY=0x${hex}`), ['wallet-key'])
  assert.deepEqual(rules(`const signerSecret = "${hex}"`), ['wallet-key'])
  let b58 = ''
  while (b58.length < 87) b58 = base58(randomBytes(64))
  assert.deepEqual(rules(`SOLANA_SECRET_KEY=${b58}`), ['wallet-key'])
})

test('lets through word lists in code and 64-number tables, the review on #6070', () => {
  const list = fs.readFileSync(new URL('../lib/bip39-english.txt', import.meta.url), 'utf8').trim().split('\n')
  for (const n of [12, 20, 30, 50])
    for (let k = 0; k < 200; k++) {
      const words = Array.from({ length: n }, () => list[randomBytes(2).readUInt16BE() % 2048])
      assert.deepEqual(rules(`const names = [${words.map(x => `'${x}'`).join(', ')}]`), [], `${n} quoted words`)
      assert.deepEqual(rules(`keywords: ${words.join(', ')}`), [], `${n} words with commas`)
    }
  // A plain run longer than a phrase: no 12-word window inside it counts.
  for (let k = 0; k < 200; k++) assert.deepEqual(rules(Array.from({ length: 30 }, () => list[randomBytes(2).readUInt16BE() % 2048]).join(' ')), [])
  const table = [...randomBytes(64)].join(', ')
  assert.deepEqual(rules(`const SBOX = [${table}]`), [])
  assert.deepEqual(rules(`assert.deepEqual(sig, [${table}])`), [])
  const hex = randomBytes(32).toString('hex')
  assert.deepEqual(rules(`const seed = "${hex}" // test seed`), [])
  assert.deepEqual(rules(`keypair pubkey: ${hex}`), [])
  assert.deepEqual(rules(`const pk = "${hex}"`), [])
})

test('lets through hashes, transaction signatures and placeholder keys', () => {
  const hex = randomBytes(32).toString('hex')
  assert.deepEqual(rules(`sha256 ${hex}`), [])
  assert.deepEqual(rules(`"integrity": "${hex}"`), [])
  assert.deepEqual(rules(`private key hash ${hex}`), [])
  assert.deepEqual(rules(`PRIVATE_KEY=0x${'0'.repeat(64)}`), [])
  let sig = ''
  while (sig.length < 87) sig = base58(randomBytes(64))
  assert.deepEqual(rules(`tx signature ${sig}`), [])
  assert.deepEqual(rules(`see https://solscan.io/tx/${sig}`), [])
})
