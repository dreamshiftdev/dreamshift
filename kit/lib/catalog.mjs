// Where connectors come from, in this order:
//  1. recipes.json in this repo: tested by us (takes precedence)
//  2. Anthropic's connector directory (the list claude.ai shows), read from its public registry API
//     without any login, cached for a day
//  3. The official MCP Registry (registry.modelcontextprotocol.io), searched live. Anyone can publish
//     there, but a name like com.notion/… needs control of notion.com. Only entries the service itself
//     publishes ("vendor") are offered unless you ask for all; registry proxies are marked as such.
import fs from 'node:fs'
import path from 'node:path'
import { CACHE_DIR, KIT, readJson, slug, writeJson } from './util.mjs'

const DIRECTORY_URL = 'https://api.anthropic.com/mcp-registry/v0/servers'
const VISIBILITY = 'commercial,gsuite,enterprise,health'
const CACHE = path.join(CACHE_DIR, 'directory.json')
const DAY = 24 * 60 * 60 * 1000
const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0/servers'
// Publishers that run other people's services through their own servers (and their own key).
const PROXIES = ['ai.smithery', 'ai.waystation', 'io.github.pipeworx-io', 'com.pulsemcp']

export function recipes() {
  return readJson(path.join(KIT, 'recipes.json'), { recipes: {} }).recipes
}

export async function directory({ refresh = false } = {}) {
  const cached = readJson(CACHE, null)
  if (!refresh && cached && Date.now() - cached.fetchedAt < DAY) return cached.entries
  try {
    const entries = []
    let cursor
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ version: 'latest', limit: '100', visibility: VISIBILITY })
      if (cursor) q.set('cursor', cursor)
      const res = await fetch(`${DIRECTORY_URL}?${q}`, { signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(`directory: HTTP ${res.status}`)
      const data = await res.json()
      for (const s of data.servers ?? []) {
        const e = toEntry(s)
        if (e) entries.push(e)
      }
      cursor = data.metadata?.nextCursor
      if (!cursor) break
    }
    // An empty answer is an outage of the directory, not an empty directory: keep the last list.
    if (!entries.length) throw new Error('directory: empty answer')
    writeJson(CACHE, { fetchedAt: Date.now(), entries }, { indent: 0, mode: 0o644 })
    return entries
  } catch {
    // Unreachable or empty: the last list, else none (recipes and the MCP Registry still answer).
    return cached?.entries?.length ? cached.entries : []
  }
}

function toEntry({ server, _meta }) {
  const remote = (server.remotes ?? []).find(r => r.type === 'streamable-http') ?? server.remotes?.[0]
  if (!remote) return null
  const title = server.title ?? server.name
  return {
    id: slug(title),
    title,
    registryName: server.name,
    description: server.description ?? '',
    url: remote.url,
    transport: remote.type === 'sse' ? 'sse' : 'http',
    headers: (remote.headers ?? []).map(h => ({ name: h.name, value: h.value, secret: !!h.isSecret, required: !!h.isRequired })),
    tools: _meta?.['com.anthropic.api/mcp-registry']?.toolNames?.length ?? null,
    trust: 'anthropic',
    vendor: null,
  }
}

// Namespaces where anyone gets a subdomain: app.lovable.<site> is a Lovable user, not Lovable.
const HOSTING = ['app.vercel', 'app.lovable', 'dev.workers', 'app.netlify', 'app.onrender', 'com.herokuapp', 'dev.pages', 'app.fly', 'app.replit']
const GENERIC = ['mcp', 'mcp-server', 'server', 'remote-mcp']

/**
 * Who publishes a registry entry, from its name (namespace/server) and where it runs. The registry
 * only lets you publish com.notion/… if you control notion.com, and io.github.notion/… if you are
 * the GitHub org "notion".
 *   vendor     the service publishes it itself: named after the namespace, running on its domain
 *   proxy      a third party relaying other services through its own servers (and its own key)
 *   community  everything else
 * `vendor` is the publisher's name (notion, linear …), to check it against what you searched for.
 */
export function trustOf(name, title = '', url) {
  const [ns, part = ''] = name.split('/')
  const labels = ns.toLowerCase().split('.')
  if (PROXIES.some(p => ns === p || ns.startsWith(`${p}.`))) return { trust: 'proxy', vendor: null }
  if (labels.length < 2 || HOSTING.some(h => ns.startsWith(`${h}.`))) return { trust: 'community', vendor: null }
  const github = ns.startsWith('io.github.')
  const label = github ? labels[2] : labels[1]
  const domain = github ? null : [...labels].reverse().join('.')
  const words = slug(`${part} ${title}`).split('-')
  const named = GENERIC.includes(part.toLowerCase()) || words.includes(label) || slug(part) === label
  let host = ''
  try {
    host = url ? new URL(url).hostname : ''
  } catch {}
  const onDomain = !url || (github ? host.includes(label) : host === domain || host.endsWith(`.${domain}`))
  return named && onDomain && label ? { trust: 'vendor', vendor: label } : { trust: 'community', vendor: null }
}

/**
 * Registry entries for a service. A plain name search matches anywhere in the name ("github" hits
 * every io.github.* entry), so vendors are looked up by namespace: ".notion/" finds com.notion/…,
 * ".slack." finds com.slack.mcp/…. `all` adds the plain search.
 */
async function registryFor(q, all) {
  const word = slug(q)
  const queries = [`.${word}/`, `.${word}.`, ...(all ? [q] : [])]
  const seen = new Map()
  for (const r of await Promise.all(queries.map(x => registry(x).catch(() => [])))) for (const e of r) seen.set(e.registryName, e)
  return [...seen.values()]
}

/** True when a vendor entry belongs to the service the query names (com.notion for "notion"). */
const isVendorFor = (e, q) => e.trust === 'vendor' && !!e.vendor && (slug(q) === e.vendor || slug(q).split('-').includes(e.vendor))

/**
 * The connector name for a registry entry: its title without "mcp"/"server" words (figma-mcp-server → figma), or,
 * when nothing is left (Cloudflare, Notion, Stripe … all have the title "mcp"), the publisher from the namespace
 * (com.cloudflare.mcp/mcp → cloudflare, io.github.zoom/… → zoom). Never the bare "mcp": a second such service would
 * overwrite the first.
 */
export function registryId(registryName, title = '') {
  const words = slug(title).split('-').filter(w => w && !['mcp', 'server', 'remote'].includes(w))
  if (words.length) return words.join('-')
  const labels = (registryName.split('/')[0] ?? '').toLowerCase().split('.')
  const owner = registryName.startsWith('io.github.') ? labels[2] : labels[1]
  return slug(owner || registryName.split('/').pop() || registryName)
}

function fromRegistry({ server }) {
  const remote = (server.remotes ?? []).find(r => r.type === 'streamable-http') ?? server.remotes?.find(r => r.type === 'sse')
  const pkg = (server.packages ?? []).find(p => ['npm', 'pypi'].includes(p.registryType) && (p.transport?.type ?? 'stdio') === 'stdio')
  if (!remote && !pkg) return null
  const title = server.title ?? server.name.split('/')[1] ?? server.name
  return {
    id: registryId(server.name, title),
    title,
    registryName: server.name,
    description: server.description ?? '',
    url: remote?.url,
    transport: remote ? (remote.type === 'sse' ? 'sse' : 'http') : 'stdio',
    headers: (remote?.headers ?? []).map(h => ({ name: h.name, value: h.value, secret: !!h.isSecret, required: !!h.isRequired })),
    package: remote ? null : pkg,
    ...trustOf(server.name, server.title ?? '', remote?.url),
  }
}

/** Official MCP Registry entries whose name contains the words (live, latest versions only). */
export async function registry(query) {
  const out = []
  let cursor
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ search: query, version: 'latest', limit: '100' })
    if (cursor) q.set('cursor', cursor)
    const res = await fetch(`${REGISTRY_URL}?${q}`, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error(`registry: HTTP ${res.status}`)
    const data = await res.json()
    for (const s of data.servers ?? []) {
      const e = fromRegistry(s)
      if (e) out.push(e)
    }
    cursor = data.metadata?.nextCursor
    if (!cursor) break
  }
  return out
}

const score = (q, e) => {
  const t = `${e.id} ${e.title} ${e.registryName}`.toLowerCase()
  if (e.id === q) return 100
  if (e.title.toLowerCase() === q) return 90
  if (e.id.startsWith(q)) return 70
  if (t.includes(q)) return 50
  if (e.description.toLowerCase().includes(q)) return 10
  return 0
}

/** Directory entries are vetted by Anthropic; many are also published by the service itself. */
export const dirTrust = e => (trustOf(e.registryName, e.title, e.url).trust === 'vendor' ? 'vendor' : 'anthropic')

const RANK = { recipe: 3, anthropic: 2, vendor: 1, community: 0, proxy: 0 }

/** A server URL for comparison: same host and path whatever the scheme or a trailing slash. */
export const normUrl = u => {
  try {
    const x = new URL(u)
    return `${x.host}${x.pathname.replace(/\/+$/, '')}${x.search}`
  } catch {
    return u
  }
}

/** Recipes, directory and registry entries matching the query, best first. `all` adds community entries. */
export async function search(query, { all = false } = {}) {
  const q = query.toLowerCase().trim()
  const own = Object.entries(recipes())
    .filter(([id, r]) => id.includes(q) || r.title.toLowerCase().includes(q))
    .map(([id, r]) => ({ id, title: r.title, kind: 'recipe', trust: 'tested', description: r.summary ?? '', score: 200 + RANK.recipe }))
  const taken = new Set(Object.keys(recipes()))
  // A recipe on the vendor's own server (Linear with a key) replaces that server's directory entry.
  const recipeUrls = new Set(Object.values(recipes()).map(r => r.server?.url).filter(Boolean).map(normUrl))
  const dirAll = await directory()
  const dir = dirAll
    .filter(e => !recipeUrls.has(normUrl(e.url)))
    .map(e => ({ ...e, id: taken.has(e.id) ? e.registryName : e.id, kind: 'directory', trust: dirTrust(e), score: score(q, e) + RANK.anthropic }))
    .filter(e => e.score > RANK.anthropic)
  // Registry: skip what the directory already has (same name or URL) and, unless asked, all but vendors.
  const known = new Set([...dirAll.map(e => e.registryName), ...dirAll.map(e => normUrl(e.url))])
  let reg = []
  try {
    reg = (await registryFor(q, all))
      .filter(e => !known.has(e.registryName) && !(e.url && known.has(normUrl(e.url))))
      .filter(e => all || isVendorFor(e, q))
      .map(e => ({ ...e, id: e.registryName, kind: 'registry', score: score(q, e) + RANK[e.trust] }))
      .filter(e => e.score > RANK[e.trust])
  } catch {}
  return [...own, ...dir, ...reg].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
}

/** Exactly one connector for a name: a recipe id, a directory id/title, a registry name, or null. */
export async function resolve(name) {
  const q = name.toLowerCase().trim()
  const r = recipes()[q]
  if (r) return { kind: 'recipe', id: q, trust: 'tested', ...r }
  const dir = await directory()
  const exact = dir.filter(e => e.id === q || e.title.toLowerCase() === q || e.registryName.toLowerCase() === q)
  if (exact.length === 1) return { kind: 'directory', ...exact[0], trust: dirTrust(exact[0]) }
  const close = dir.filter(e => e.id.startsWith(q))
  if (close.length === 1) return { kind: 'directory', ...close[0], trust: dirTrust(close[0]) }
  // Registry: an exact registry name is taken whoever published it (you typed it); a plain name only
  // when exactly one vendor entry matches.
  let reg = []
  try {
    reg = q.includes('/') ? await registry(q) : await registryFor(q, false)
  } catch {}
  const byName = reg.filter(e => e.registryName.toLowerCase() === q)
  if (byName.length === 1) return { kind: 'registry', ...byName[0], id: registryId(byName[0].registryName, byName[0].title) }
  const vendors = reg.filter(e => isVendorFor(e, q))
  if (vendors.length === 1) return { kind: 'registry', ...vendors[0] }
  return null
}

export const directoryCachePath = CACHE
export const cacheExists = () => fs.existsSync(CACHE)
