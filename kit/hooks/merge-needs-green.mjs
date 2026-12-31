#!/usr/bin/env node
// taskdesk merge-needs-green: a PreToolUse hook that stops a PR merge while its checks fail or still run.
// Branch protection needs a paid GitHub plan for private repos; this guards every agent's merge for free.
// Checked: `gh pr merge [<number|url|branch>] [-R owner/repo]` as a command (also `gh pr -R owner/repo merge`, gh by a
// full path or as `\gh`, and the REST call `gh api`/`curl` …/repos/<owner>/<repo>/pulls/<n>/merge), and the GitHub MCP tools
// `mcp__github*__merge_pull_request` (owner, repo, pullNumber; also the GitHub plugin's and the claude.ai connector's: githubTool). It asks `gh pr checks --json name,bucket`, only the
// required checks when the branch has any (`--required`; in dreamshiftdev/dreamshift the CI core, while iOS, Android,
// the design audit and the desktop builds run after the merge), else all of them:
// a check in "fail" or "cancel" blocks, one in "pending" blocks (wait with `gh pr checks <n> --watch --required --interval 60`).
// No checks, or gh cannot answer: the merge may run (the hook never blocks on its own error).
// A Mac build stands in for a slow macOS CI check that still runs: after the agent built and tested the PR's head commit
// on the person's Mac, it sets a commit status `mac-build/<check name>` = success on that commit (`MAC_BUILD` below).
// A check in "pending" with such a passing status no longer blocks; a failed check always blocks, and a new push needs
// a new Mac build (the status belongs to one commit).
// Bot levels: a Dreamshift Bot's session has TASKDESK_BOT_LEVEL (0 watch, 1 propose, 2 merge on green, 3 deploy). Below 2
// every PR merge is refused (also by GraphQL or by handing it to a merge queue, mergesOtherwise), below 3 every deploy
// or publish command (DEPLOY below). The Bot then asks on a card.
// Merge queue: in a repository with a `queue` label (`gh label list`; any gh error counts as none) a direct merge is
// refused for same-repo PRs into the default branch: the agent labels the PR `queue` and waits for the queue
// (dreamshiftdev/dreamshift: scripts/merge-queue). Forks, stacked PRs and emergency commands may still merge by hand.
// Cancelled runs: `gh run cancel`, the REST cancel and force-cancel calls (`gh api`/`curl` …/actions/runs/<id>/cancel)
// and the GitHub MCP `cancel_workflow_run` (or `actions_run_trigger` with a cancel method) are refused everywhere: builds and deploys run to the end. Only in an
// emergency: a command that starts with `TASKDESK_EMERGENCY=1` and names its reason in a `# comment` (CANCEL below).
// GitHub quota: `gh run watch` and `gh pr checks --watch` need `--interval 60` or more (watchBlock): every session of
// a gh login shares one REST quota.
// Turned on by a profile that lists "merge-needs-green" under "hooks" (profiles/team).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// A shell value: "…", '…', $(…) and `…` may hold spaces.
const VALUE = String.raw`(?:"(?:\\.|[^"\\\n])*"|'[^'\n]*'|\$\([^)\n]*\)|\`[^\`\n]*\`|\\.|[^\s"'\`\\$]|\$(?!\())*`
/** What may stand before a command on its line: shell words, sudo or env with options, VAR=value. */
export const BEFORE = String.raw`(?:(?:if|elif|while|until|time|!|\{|(?:sudo|env)(?:[ \t]+-\w*u[ \t]+\w\S*|[ \t]+-(?!\w*u\s)\S+)*|command|exec|nohup|timeout\s+\S+|\w+=${VALUE})[ \t]+)*`
const AT = String.raw`(?:^|[;&|(\n\`]|\b(?:then|do|else|xargs(?:\s+-\S+)*)\s|\b(?:ba|z|da)?sh\s+-\w*c\s+['"])\s*${BEFORE}`
// gh also by a full path or with a leading backslash (`/usr/bin/gh`, `\\gh`), and with -R/--repo between pr and merge.
const GH = String.raw`(?:\\|[^\s;&|()'"]*/)?gh`
const MERGE_HEAD = new RegExp(AT + GH + String.raw`\s+pr\s+((?:(?:-R|--repo)(?:\s+|=)\S+\s+)*)merge\b`)
/** The REST merge call (`gh api …/pulls/<n>/merge`, `curl …/pulls/<n>/merge`): repos/<owner>/<repo>/pulls/<n>/merge. */
const MERGE_API = new RegExp(AT + String.raw`(?:` + GH + String.raw`\s+api|(?:\\|[^\s;&|()'"]*/)?curl)\b[^;&|\n\`]*?repos/([^/\s'"]+/[^/\s'"]+)/pulls/(\d+)/merge\b`)

/** A GitHub MCP tool by its name: a server of its own (`mcp__github__…`, `mcp__github-acme__…`), the GitHub plugin's
 *  (Claude Code names a plugin's tools `mcp__plugin_<plugin>_<server>__…`: `mcp__plugin_github_github__…`) or the
 *  claude.ai connector (`mcp__claude_ai_GitHub__…`). */
export const githubTool = (name, tool) => new RegExp(String.raw`^mcp__(?:plugin_[^_]+_|claude_ai_)?github[^_]*__${tool}$`, 'i').test(name)

/** Slice the rest of one shell command from `from`, stopping at a separator or closing `)` / `` ` `` outside quotes. */
function commandTail(cmd, from) {
  let q = '', depth = 0
  for (let i = from; i < cmd.length; i++) {
    const ch = cmd[i]
    if (q === "'") { if (ch === "'") q = ''; continue }
    if (ch === '\\') { i++; continue }
    if (q === '"') { if (ch === '"') q = ''; continue }
    if (ch === "'" || ch === '"') { q = ch; continue }
    if (ch === '(') { depth++; continue }
    if (ch === ')') { if (depth === 0) return cmd.slice(from, i); depth--; continue }
    if ((depth === 0 && (ch === ';' || ch === '&' || ch === '|' || ch === '`')) || ch === '\n') return cmd.slice(from, i)
  }
  return cmd.slice(from)
}

function parseCliMerge(headArgs, tail) {
  const words = (`${headArgs} ${tail}`.match(/"[^"]*"|'[^']*'|[^\s)]+/g) ?? [])
  let target = ''
  let repo = null
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    // The shell takes these itself: a comment ends the command, a redirection (and its file) is no argument of gh.
    if (w.startsWith('#')) break
    const redirect = /^\d*[<>]+(.*)$/.exec(w)
    if (redirect) { if (!redirect[1]) i++; continue }
    if (w === '-R' || w === '--repo') { repo = words[++i]?.replace(/^['"]|['"]$/g, '') ?? null; continue }
    if (w.startsWith('--repo=')) { repo = w.slice(7).replace(/^['"]|['"]$/g, ''); continue }
    if (/^-(t|b|F|A|-subject|-body|-body-file|-author-email|-match-head-commit)$/.test(w)) { i++; continue }
    if (w.startsWith('-')) continue
    if (!target) target = w.replace(/^['"]|['"]$/g, '')
  }
  return { target, repo }
}

/** Every PR a tool call merges, in order: [{ target, repo }, …] (target '' = the current branch's PR). */
export function mergeTargets(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  if (githubTool(name, 'merge_pull_request')) {
    if (!input.owner || !input.repo || !input.pullNumber) return []
    return [{ target: String(input.pullNumber), repo: `${input.owner}/${input.repo}` }]
  }
  if (name !== 'Bash') return []
  const cmd = String(input.command ?? '')
  const found = []
  for (const m of cmd.matchAll(new RegExp(MERGE_HEAD.source, 'g'))) {
    found.push({ index: m.index, ...parseCliMerge(m[1], commandTail(cmd, m.index + m[0].length)) })
  }
  for (const api of cmd.matchAll(new RegExp(MERGE_API.source, 'g'))) {
    // The REST merge is a PUT; a GET on the same address only asks whether the PR is merged.
    const put = /(?:-X|--method|--request)(?:\s+|=)?['"]?PUT\b/i.test(api[0] + commandTail(cmd, api.index + api[0].length))
    if (put) found.push({ index: api.index, target: api[2], repo: api[1] })
  }
  found.sort((a, b) => a.index - b.index)
  return found.map(({ target, repo }) => ({ target, repo }))
}

/** The first PR a tool call merges: { target, repo } (target '' = the current branch's PR), or null. */
export function mergeTarget(call) {
  return mergeTargets(call)[0] ?? null
}

/** Commands that cancel a workflow run (also behind xargs or inside a quoted `bash -c '…'`). */
export const CANCEL = new RegExp(AT + String.raw`(?:gh\s+run\s+cancel\b|(?:gh\s+api|curl)\b[^;&|\n]*actions/runs/[^\s/]+/(?:force-)?cancel\b)`)

/** An emergency command: it starts with TASKDESK_EMERGENCY=1 and names its reason in a trailing `# comment`. */
export const isEmergency = (cmd) => /^\s*TASKDESK_EMERGENCY=1\s/.test(cmd) && /\s#\s*\S[^\n]*$/.test(cmd)

/** Why this call may not cancel a run, or null: only `TASKDESK_EMERGENCY=1 <command>  # <reason>` may. */
export function cancelBlock(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  const how = 'Builds and deploys always run to the end. Only in an emergency (label the fix `queue:hotfix`): start the command with `TASKDESK_EMERGENCY=1` and name the reason in a comment, e.g. `TASKDESK_EMERGENCY=1 gh run cancel <id>  # <why>`.'
  if (githubTool(name, 'cancel_workflow_run')) return `no cancelling of workflow runs. ${how}`
  if (githubTool(name, 'actions_run_trigger') && /cancel/.test(String(input.method ?? ''))) return `no cancelling of workflow runs. ${how}`
  if (name !== 'Bash') return null
  const cmd = String(input.command ?? '')
  if (!CANCEL.test(cmd) || isEmergency(cmd)) return null
  return `no cancelling of workflow runs. ${how}`
}

/** Watching a run or a PR's checks: `gh run watch` (polls every 3 s by default), `gh pr checks --watch` (10 s). */
const WATCH = new RegExp(AT + String.raw`gh\s+(?:run\s+watch\b|pr\s+checks\b(?=[^;&|\n]*\s--watch\b))([^;&|\n]*)`)
export const MIN_INTERVAL = 60

/** Why this call may not watch at that pace, or null: every session of a gh login shares one REST quota (5000/h). */
export function watchBlock(call) {
  if (call?.tool_name !== 'Bash') return null
  const m = WATCH.exec(String(call?.tool_input?.command ?? ''))
  if (!m) return null
  const i = /(?:^|\s)(?:-i|--interval)(?:\s+|=)(\d+)\b/.exec(m[1])
  if (i && Number(i[1]) >= MIN_INTERVAL) return null
  return `watching GitHub that often uses up the REST quota every session of this gh login shares (5000 calls an hour). Add \`--interval ${MIN_INTERVAL}\` (or more), or in a repository with a merge queue wait with its \`wait\` command.`
}

/** The repository a merge target names: its -R, else the owner/repo of a PR URL, else null (the cwd's). */
export function repoOf(t) {
  if (t.repo) return t.repo
  const m = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/.exec(t.target || '')
  return m ? m[1] : null
}

/** The refusal of a direct merge in a repository with a merge queue (labels: the repo's label names). pr: { base, fork,
 * head, trunk } from gh (null: unknown, never refused). The queue takes only same-repo PRs into the default branch, so
 * forks, stacked PRs and a back-merge of the trunk may still be merged by hand; so may an emergency command. */
export function queueBlock(t, labels, pr, command = '') {
  if (!Array.isArray(labels) || !labels.includes('queue')) return null
  if (!pr || !pr.trunk || pr.base !== pr.trunk || pr.fork || pr.head === pr.trunk) return null
  if (isEmergency(command)) return null
  const n = /(\d+)\/?$/.exec(t.target || '')?.[1] || '<n>'
  return `this repository merges through its merge queue: never merge by hand. Label the PR instead: \`gh pr edit ${n} --add-label queue\` (an urgent fix: \`queue:hotfix\`), then wait with \`node scripts/merge-queue/merge-queue.mjs wait ${n}\` (or the queue command the repo's CLAUDE.md names).`
}

/** Commands that ship to production or publish: deploy scripts and the usual deploy CLIs. */
export const DEPLOY = new RegExp(String.raw`(?:^|[\s;&|("'/])(?:update-server\.sh|public-publish\.sh|wrangler\s+(?:pages\s+)?deploy|vercel\b[^;&|\n]*--prod|fly\s+deploy|kamal\s+deploy|(?:pnpm|npm|yarn)\s+(?:run\s+)?deploy\b|gh\s+workflow\s+run\s+\S*deploy|git\s+push\s+(?:\S+\s+)*(?:heroku|production)\b)`)

/** A merge by another way than `gh pr merge` or the REST call: the GraphQL merge, enqueue or auto-merge mutations, and
 *  handing a PR to a merge queue (its `queue` label by gh, the REST labels call or a GitHub MCP tool, or the queue's
 *  own `enqueue` command). Only for the Bot levels: in a repository with a queue, labelling is how a PR merges. */
export function mergesOtherwise(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  if (/^mcp__/.test(name) && githubTool(name, '\\w+') && Array.isArray(input.labels)) return input.labels.some((l) => /^queue\b/.test(String(l)))
  if (name !== 'Bash') return false
  const cmd = String(input.command ?? '')
  if (/\bgraphql\b/.test(cmd) && /\b(?:mergePullRequest|enqueuePullRequest|enablePullRequestAutoMerge)\b/.test(cmd)) return true
  // --add-label on an edit, --label on a new PR (on `gh pr list` it only filters).
  if (/--add-label(?:\s+|=)['"]?(?:[^\s'"]*,)?queue\b/.test(cmd)) return true
  if (/\b(?:pr|issue)\s+create\b[^;&|\n]*--label(?:\s+|=)['"]?(?:[^\s'"]*,)?queue\b/.test(cmd)) return true
  if (/issues\/\d+\/labels\b[^\n]*\bqueue\b/.test(cmd)) return true
  return /merge-queue\.mjs['"]?\s+enqueue\b/.test(cmd)
}

/** Why a Bot at this level may not run this call, or null. level: TASKDESK_BOT_LEVEL ('' = not a Bot). */
export function levelBlock(call, level) {
  if (level === undefined || level === null || level === '') return null
  const l = Number(level)
  if (!Number.isFinite(l)) return null
  if (l < 2 && (mergeTarget(call) || mergesOtherwise(call))) return `this Bot is at level ${l}: merging needs level 2. Put the ready merge on a card (or ask the person to raise the level in Bot settings).`
  if (l < 3 && call?.tool_name === 'Bash' && DEPLOY.test(String(call?.tool_input?.command ?? ''))) return `this Bot is at level ${l}: deploying or publishing needs level 3. Put it on a card (or ask the person to raise the level in Bot settings).`
  return null
}

/** The commit status context a Mac build sets for the CI check it stands in for. */
export const MAC_BUILD = 'mac-build/'

/** Why the merge must wait, or null: checks = [{ name, bucket }]. */
export function verdict(checks) {
  const bad = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel')
  if (bad.length) return `checks failed: ${bad.map((c) => c.name).join(', ')}. Fix them first; never merge red.`
  const onMac = new Set(checks.filter((c) => c.bucket === 'pass' && c.name.startsWith(MAC_BUILD)).map((c) => c.name.slice(MAC_BUILD.length)))
  const wait = checks.filter((c) => c.bucket === 'pending' && !onMac.has(c.name))
  if (wait.length) return `checks still run: ${wait.map((c) => c.name).join(', ')}. Wait with \`gh pr checks <n> --watch --interval 60\`, then merge.`
  return null
}

/** Why any merge in `call` must wait or use the merge queue, or null. `runGh` runs `gh <args>`. */
export function checkMerges(call, runGh = (args, cwd, timeout) => spawnSync('gh', args, { cwd, encoding: 'utf8', timeout }).stdout) {
  const targets = mergeTargets(call)
  if (!targets.length) return null
  const cwd = call?.cwd || process.cwd()
  const cmd = String(call?.tool_input?.command ?? '')
  for (const t of targets) {
    const repo = repoOf(t)
    const rr = repo ? ['--repo', repo] : []
    let labels = []
    try { labels = (JSON.parse(runGh(['label', 'list', ...rr, '--search', 'queue', '--json', 'name', '--limit', '50'], cwd, 10_000) || '[]') || []).map((l) => l.name) } catch {}
    let pr = null
    if (labels.includes('queue')) {
      try {
        const p = JSON.parse(runGh(['pr', 'view', ...(t.target ? [t.target] : []), ...rr, '--json', 'baseRefName,headRefName,isCrossRepository'], cwd, 10_000))
        const r = JSON.parse(runGh(['repo', 'view', ...(repo ? [repo] : []), '--json', 'defaultBranchRef'], cwd, 10_000))
        pr = { base: p.baseRefName, head: p.headRefName, fork: p.isCrossRepository, trunk: r.defaultBranchRef?.name }
      } catch {}
    }
    const queued = queueBlock(t, labels, pr, cmd)
    if (queued) return queued
    const args = ['pr', 'checks', ...(t.target ? [t.target] : []), ...(t.repo ? ['--repo', t.repo] : []), '--json', 'name,bucket']
    const ask = (extra) => {
      try { const v = JSON.parse(runGh([...args, ...extra], cwd, 25_000) || '[]'); return Array.isArray(v) ? v : [] } catch { return null }
    }
    // The required checks when the branch has any (only the core blocks; the slow ones run after the merge),
    // else every check.
    const required = ask(['--required'])
    const checks = required && required.length ? required : ask([])
    if (!checks) continue
    const why = Array.isArray(checks) ? verdict(checks) : null
    if (why) return `PR ${t.target || '(current branch)'}: ${why}`
  }
  return null
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try { call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') } catch { process.exit(0) }
  const lv = levelBlock(call, process.env.TASKDESK_BOT_LEVEL)
  if (lv) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${lv}\n`)
    process.exit(2)
  }
  const cancel = cancelBlock(call) || watchBlock(call)
  if (cancel) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${cancel}\n`)
    process.exit(2)
  }
  const why = checkMerges(call)
  if (why) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${why}\n`)
    process.exit(2)
  }
  process.exit(0)
}
