// "A download piped into something": does a shell command pipe a download (curl, wget) into a stage that could run
// what it receives? Used by hooks/pinned-installs.mjs. The rule is inverted: a stage after a download is refused unless
// its first real word (after env, sudo with its options, command, nohup, an absolute path, a subshell or brace) is a
// known data tool, or an interpreter that runs a script FILE (or `python -m json.tool`), or runs -c/-e/-p code that
// does not touch stdin. xargs, unknown programs, $SHELL and anything unparsed are refused. Not a shell: no expansion.
// Not covered: a download in one group and its pipe in another (`( curl x; echo ) | sh` is covered, `a=$(curl x); sh`
// is not, it is no pipe).
import { words } from './shellwords.mjs'

const DOWNLOADERS = new Set(['curl', 'wget', 'aria2c'])
const DATA_TOOLS = new Set([
  'jq', 'yq', 'tail', 'head', 'grep', 'egrep', 'fgrep', 'rg', 'tee', 'cat', 'tac', 'wc', 'cut', 'sort', 'uniq', 'tr', 'nl', 'rev', 'fold', 'column',
  'sha1sum', 'sha224sum', 'sha256sum', 'sha384sum', 'sha512sum', 'shasum', 'md5sum', 'b2sum', 'cksum', 'xxd', 'od', 'file', 'base64',
  'gunzip', 'gzip', 'zcat', 'bzip2', 'bzcat', 'xz', 'xzcat', 'tar', 'gpg', 'apt-key', 'pv', ...DOWNLOADERS,
])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'rbash'])
const DATA_MODULES = new Set(['json.tool'])
const KEYWORDS = new Set(['if', 'then', 'do', 'else', 'elif', 'while', 'until', '!', '{', '$', 'time', 'exec', 'builtin', 'nohup', 'setsid', 'busybox', 'chronic'])
// Code handed to an interpreter as an argument is data on the pipe only while it never reads stdin or runs a substitution.
const TOUCHES_STDIN = /cat|stdin|\$\(|`|<\(|\/dev\/|\/proc\/|ARGF|\bgets|read|input|open\s*\(\s*0|<&|<>|\$</i
const REDIRECT = /^(?:\d+)?(?:>>|>&|<&|<<<|<<|<>|>|<)(.*)$/
const SUDO_VALUE = new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U', '-r', '-t', '--user', '--group', '--host', '--prompt', '--close-from', '--chdir', '--chroot', '--role', '--type', '--command-timeout', '--other-user'])

const base = (w) => (w.includes('/') ? w.slice(w.lastIndexOf('/') + 1) : w)
const family = (name) => (/^pypy\d*(?:\.\d+)*$|^python\d*(?:\.\d+)*$/.test(name) ? 'python' : name === 'nodejs' ? 'node' : name)

/** The first real command of a stage as { name, args } (wrappers and assignments off, redirections out of args); null when it cannot be told. */
function realCommand(ws) {
  const list = []
  for (let i = 0; i < ws.length; i++) {
    const r = REDIRECT.exec(ws[i])
    if (r) {
      if (!r[1]) i++
    } else list.push(ws[i])
  }
  let i = 0
  const more = () => i < list.length
  while (more()) {
    const w = list[i]
    const name = base(w)
    if (/^[A-Za-z_]\w*=/.test(w) || KEYWORDS.has(name)) i++
    else if (name === 'command') {
      i++
      while (more() && /^-[pvV]+$/.test(list[i])) i++
    } else if (name === 'env') {
      i++
      while (more()) {
        const o = list[i]
        if (o === '--') i++
        else if (/^[A-Za-z_]\w*=/.test(o)) i++
        else if (o === '-S' || o === '--split-string' || /^-S/.test(o) || o.startsWith('--split-string=')) return null
        else if (o === '-u' || o === '--unset' || o === '-C' || o === '--chdir') i += 2
        else if (o.startsWith('-')) i++
        else break
      }
    } else if (name === 'sudo' || name === 'doas') {
      i++
      while (more() && list[i].startsWith('-') && list[i] !== '--') {
        const o = list[i]
        if (/^-[a-zA-Z]*[si]/.test(o) && !o.startsWith('--')) return null // sudo -s / -i: a shell
        i += SUDO_VALUE.has(o) ? 2 : 1
      }
      if (list[i] === '--') i++
    } else if (name === 'nice' || name === 'ionice' || name === 'stdbuf') {
      i++
      while (more() && list[i].startsWith('-')) i += /^-[nc]$|^-[ioe]$/.test(list[i]) ? 2 : 1
    } else if (name === 'timeout') {
      i++
      while (more() && list[i].startsWith('-')) i += /^-[sk]$/.test(list[i]) ? 2 : 1
      i++ // the duration
    } else if (name === 'xargs') return null
    else return { name: family(name), args: list.slice(i + 1) }
  }
  return { name: '', args: [] }
}

// Short options as a cluster ("-lc", "-Wignore"): calls fn(letter, rest) per letter; fn returns true when it took the rest of the cluster.
function cluster(word, fn) {
  for (let k = 1; k < word.length; k++) if (fn(word[k], word.slice(k + 1))) return
}

/** A shell, python, node, perl or ruby after a download: true when it takes its program from what is piped in. */
function readsProgram(name, args) {
  const codes = []
  let script = null
  let stdin = false
  const longValue = name === 'node' ? /^--(?:require|import|loader|experimental-loader|input-type|conditions|env-file)$/ : /^--(?:rcfile|init-file|check-hash-based-pycs)$/
  for (let i = 0; i < args.length && script === null; i++) {
    const w = args[i]
    if (w === '--') {
      script = args[i + 1] ?? null
      stdin = script === null
      break
    }
    if (w === '-') return true
    if (name === 'node' && (w === '--eval' || w === '--print' || w === '-pe')) codes.push(args[++i] ?? '')
    else if (w.startsWith('--')) {
      if (/^--(?:eval|print)=/.test(w)) codes.push(w.slice(w.indexOf('=') + 1))
      else if (longValue.test(w)) i++
      else if (name === 'node' && w === '--interactive') return true
    } else if (w[0] === '-' || (name !== 'python' && name !== 'node' && name !== 'perl' && name !== 'ruby' && w[0] === '+')) {
      let skip = 0
      cluster(w, (c, rest) => {
        const value = () => {
          if (rest) return rest
          skip = 1
          return args[i + 1] ?? ''
        }
        if (SHELLS.has(name)) {
          if (c === 'c' && !skip) {
            skip = 1
            codes.push(args[i + 1] ?? '')
          } else if (c === 's' || c === 'i') stdin = true
          else if (c === 'o' || c === 'O') return (skip = rest ? 0 : 1), true
          return false
        }
        if (name === 'python') {
          if (c === 'c') codes.push(value())
          else if (c === 'm') {
            const mod = value()
            if (!DATA_MODULES.has(mod)) stdin = true
            else codes.push('')
          } else if (c === 'i') stdin = true
          else if (c === 'W' || c === 'X' || c === 'Q' || c === 'Y') return (skip = rest ? 0 : 1), true
          return c === 'c' || c === 'm'
        }
        if (name === 'node') {
          if (c === 'e' || c === 'p') codes.push(value())
          else if (c === 'r' || c === 'C') return (skip = rest ? 0 : 1), true
          else if (c === 'i') stdin = true
          return c === 'e' || c === 'p'
        }
        // perl and ruby: -e code; the loops -n/-p/-a read stdin as data for code, so they are refused too.
        if (c === 'e' || c === 'E') {
          codes.push(value())
          return true
        }
        if (c === 'n' || c === 'p' || c === 'a') stdin = true
        else if (c === 'I' || c === 'r' || c === 'C' || c === 'M' || c === 'm' || c === 'F' || c === 'i' || c === 'x' || c === 'd' || c === 'D') {
          if ((c === 'I' || c === 'r' || c === 'C') && !rest) skip = 1
          return true
        }
        return false
      })
      i += skip
    } else script = w
  }
  if (stdin) return true
  if (codes.length) return codes.some((c) => TOUCHES_STDIN.test(c))
  if (script === null) return true // no program given: it reads one from stdin
  return /^\/(?:dev|proc)\//.test(script) || /\$\(|`|<\(/.test(script)
}

function safeStage(ws) {
  const c = realCommand(ws)
  if (!c) return false
  if (!c.name) return true
  if (DATA_TOOLS.has(c.name)) return true
  if (SHELLS.has(c.name) || ['python', 'node', 'perl', 'ruby'].includes(c.name)) return !readsProgram(c.name, c.args)
  return false
}

const isDownload = (stage) => stage.dl || DOWNLOADERS.has(realCommand(stage.w)?.name)

/** True when `cmd` pipes a download into a stage that may run it. */
export function pipesDownloadIntoRunner(cmd) {
  const norm = String(cmd)
    .replace(/\\\r?\n/g, ' ')
    .replace(/`/g, ' ')
    .replace(/\|&/g, '|')
    .replace(/&>>?/g, '>')
    .replace(/\d*>&(?:\d+|-)/g, ' ')
  const ws = words(norm)
  const pipelines = [[{ w: [], dl: false }]]
  let depth = 0
  let groupDl = false
  const stageOf = () => pipelines.at(-1).at(-1)
  for (let i = 0; i < ws.length; i++) {
    const t = ws[i]
    if (typeof t === 'string') {
      if (t === '{' && !stageOf().w.length) depth++
      else if (t === '}' && !stageOf().w.length && depth > 0) {
        depth--
        if (!depth && groupDl) stageOf().dl = true
        if (!depth) groupDl = false
      } else stageOf().w.push(t)
      continue
    }
    const s = t.sep
    if (s === '(') depth++
    else if (s === ')') {
      depth = Math.max(0, depth - 1)
      if (!depth && groupDl) stageOf().dl = true
      if (!depth) groupDl = false
    } else if (s === '|') pipelines.at(-1).push({ w: [], dl: false })
    else if (s === '\n' && (ws[i - 1]?.sep === '|' || ws[i + 1]?.sep === '|')) continue
    else {
      if (depth && isDownload(stageOf())) groupDl = true
      pipelines.push([{ w: [], dl: false }])
    }
    if (depth && s === '|' && isDownload(pipelines.at(-1).at(-2))) groupDl = true
  }
  let hasDownload = false
  for (const stages of pipelines) {
    const d = stages.findIndex(isDownload)
    if (d < 0) continue
    hasDownload = true
    if (stages.slice(d + 1).some((st) => !safeStage(st.w))) return true
  }
  if (hasDownload && /[<>]\(/.test(norm)) return true
  // The same download handed to a runner through a substitution: sh <(curl …), bash -c "$(curl …)", eval "$(wget …)".
  return /(?:^|[\s;&|({])(?:sh|bash|zsh|dash|ksh|fish|eval|source|\.(?=\s)|python[\d.]*|node|perl|ruby)\b[^;|\n]*?(?:\$\(|<\()\s*(?:curl|wget)\b/.test(norm)
}
