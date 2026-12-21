// The `@path` imports of a CLAUDE.md or AGENTS.md as Claude Code reads them, in one place for every reader: the
// doctor's token budget (lib/budget.mjs), the agent loop's instructions (server/loopturn.ts) and the person's own
// instructions for Codex (`dreamshift _own-instructions`). Reads only the files it is given and their imports; no
// dependencies.
import fs from 'node:fs'
import path from 'node:path'

/**
 * Every `@path` import of a text with the line it is on (0-based) and whether that line is only this import: anywhere
 * in the text ("See @README.md for …", at the start or after a space; `\ ` escapes a space), none inside a code span or
 * a fenced code block (``` or ~~~), none in quotes (`@"x.md"`).
 */
export function importRefs(text) {
  const out = []
  let fence = null
  text.split('\n').forEach((line, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(line.indexOf(f[1]) + f[1].length).trim()) fence = null
      return
    }
    if (f) {
      fence = f[1]
      return
    }
    // Code spans become blanks of the same length, so an `@x` in backticks is no import.
    const masked = line.replace(/(`+)[\s\S]*?(?<!`)\1(?!`)/g, m => ' '.repeat(m.length))
    const raw = [...masked.matchAll(/(^|\s)@((?:\\ |[^\s\\])+)/g)].map(m => m[2])
    for (const r of raw) {
      if (/^["'`]/.test(r)) continue
      out.push({ ref: r.replace(/\\ /g, ' '), line: i, alone: raw.length === 1 && line.trim() === `@${r}` })
    }
  })
  return out
}

const isFile = f => !!fs.statSync(f, { throwIfNoEntry: false })?.isFile()

/**
 * The file an import of `from` names, or null when there is none: `~/` is the home folder, a relative path is from
 * `from`'s folder. "Read @README.md.": the sentence's own punctuation is no part of the path, unless a file has that name.
 */
export function importTarget(ref, from, home) {
  for (const r of new Set([ref, ref.replace(/[.,;:!?)\]]+$/, '')])) {
    if (!r) continue
    // path.join, not a string replace of '~' by the home: on Windows the home has backslashes, and the mixed path
    // broke the dedupe of files already imported (and read oddly in "Contents of ...").
    const p = r.startsWith('~/') ? path.join(home, r.slice(2)) : r
    const abs = path.isAbsolute(p) ? p : path.resolve(path.dirname(from), p)
    if (isFile(abs)) return abs
  }
  return null
}

/** How many hops of imports Claude Code follows (a file, an import of it, … four deep). */
const IMPORT_HOPS = 4

/**
 * A file with its `@path` imports, as Claude Code reads them, by the rule `taskdesk doctor` counts them with
 * (`importRefs` and `importTarget` above): an `@` reference anywhere in the text, relative to the file, `@~/…` in the
 * home folder; none in code or quotes, and only a file that exists. A line that is only an import is replaced by the
 * file; the files of imports inside a sentence ("See @README.md for …") follow the text. Up to IMPORT_HOPS deep.
 */
export function withImports(file, home, depth = 0, seen = new Set()) {
  if (seen.has(file)) return ''
  seen.add(file)
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
  if (depth >= IMPORT_HOPS) return text
  const refs = importRefs(text)
  if (!refs.length) return text
  // The imported file's text, or null when the reference is no file (a handle, a decorator, a path that is gone).
  const load = (ref) => {
    const p = importTarget(ref, file, home)
    const inner = p ? withImports(p, home, depth + 1, seen).trim() : ''
    return p && inner ? `Contents of ${p}:\n\n${inner}\n` : null
  }
  const lines = text.split('\n')
  const after = []
  for (const { ref, line, alone } of refs) {
    const got = load(ref)
    if (!got) continue
    if (alone) lines[line] = got
    else after.push(got)
  }
  return [lines.join('\n'), ...after].join('\n\n')
}

export function ownInstructions(home, dataDir) {
  for (const file of [path.join(dataDir, 'AGENTS.md'), path.join(home, '.claude', 'CLAUDE.md')]) {
    const text = withImports(file, home).trim()
    if (text) return { file, text }
  }
  return null
}
