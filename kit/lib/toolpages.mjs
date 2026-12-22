// A connector's tool list when it comes in pages (MCP "Pagination": an answer with `nextCursor` has more after it).
// Not every agent asks for the next page, and a cursor may not outlive the server that gave it, so whoever keeps a tool
// list (server/mcpproxy.ts, server/vaultmcp.ts, gateway.mjs) keeps and hands on all of it. Tests: test/toolpages.test.mjs.

/** A server that names a new cursor for ever is asked this often at most. */
const MAX_PAGES = 100

/**
 * All pages of a tools/list as one answer without a cursor. `ask(cursor)` answers one page, `{ result }` or `{ error }`
 * (undefined: the first). `whole` is false when a later page failed: `answer` then has the tools read so far, and the
 * caller must not keep it. An empty cursor is a cursor (the spec says so); one named twice ends the list, for a server
 * that never leaves it out, and a tool it repeats counts once.
 */
export async function allTools(ask) {
  const answer = await ask(undefined)
  const first = answer?.result
  if (!Array.isArray(first?.tools)) return { answer, whole: false }
  const { nextCursor, ...rest } = first
  const tools = new Map(first.tools.map(t => [t.name, t]))
  const asked = new Set()
  let whole = true
  for (let cursor = nextCursor; cursor !== undefined && cursor !== null && !asked.has(cursor); ) {
    asked.add(cursor)
    const page = asked.size < MAX_PAGES ? await Promise.resolve(ask(cursor)).catch(() => null) : null
    if (!Array.isArray(page?.result?.tools)) {
      whole = false
      break
    }
    for (const t of page.result.tools) if (!tools.has(t.name)) tools.set(t.name, t)
    cursor = page.result.nextCursor
  }
  return { answer: { ...answer, result: { ...rest, tools: [...tools.values()] } }, whole }
}
