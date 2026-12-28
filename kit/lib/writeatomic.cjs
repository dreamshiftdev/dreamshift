'use strict'
// Writing a file whole: the one way the kit, the service, the scripts and the desktop app replace a file. A reader (or a
// program that stops halfway and starts again) sees the old or the new content, never an empty or a cut-off file, as a
// plain writeFileSync leaves it between opening the file and the end of its data.
//
// - The data goes into a temp file of its own beside the target (parallel writers never share one; the same folder, so
//   the rename never crosses a file system), is flushed to disk, then renamed over the target, and the folder is
//   flushed too where the system allows it (not on Windows). A failure removes the temp file and leaves the target as
//   it was.
// - A link (a settings file or MEMORY.md kept in a dotfiles repo) stays a link: the new content goes to the file it
//   points at, also when that file is not there yet.
// - Rights: `mode` gives the file exactly that mode (0o600 for keys and tokens). Without it a file that is there keeps
//   its mode, and its owner when root writes it; a new one gets the usual mode (0o666 less the umask).
// - The whole content is in memory. A download or another stream writes its own part file and renames it when done.
//
// One copy for the kit, the service and the scripts (kit/lib) and one for the desktop app (electron/writeatomic.cjs,
// the app ships only electron/): the two files are the same, byte for byte (kit/test/writeatomic.test.mjs). No
// dependencies, CommonJS so both can load it.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

/** At most this many links are followed (the system's own limit is about as many). */
const MAX_LINKS = 40

/** The file a write lands in: links followed to the end, also to a file not there yet. */
function targetOf(file) {
  for (let i = 0; i < MAX_LINKS; i++) {
    let st
    try {
      st = fs.lstatSync(file)
    } catch {
      return file
    }
    if (!st.isSymbolicLink()) return file
    file = path.resolve(path.dirname(file), fs.readlinkSync(file))
  }
  return file
}

async function targetOfAsync(file) {
  for (let i = 0; i < MAX_LINKS; i++) {
    let st
    try {
      st = await fs.promises.lstat(file)
    } catch {
      return file
    }
    if (!st.isSymbolicLink()) return file
    file = path.resolve(path.dirname(file), await fs.promises.readlink(file))
  }
  return file
}

/** A temp name beside `file` that no other write uses at the same time (another call, another process). */
const tmpOf = file => path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)

/** Mode and owner the new file gets: the mode asked for, else the file's own mode and owner, else nothing to change. */
function rightsOf(st, mode) {
  const root = process.getuid?.() === 0
  return {
    mode: mode ?? (st ? st.mode & 0o7777 : undefined),
    owner: root && st && (st.uid !== 0 || st.gid !== 0) ? [st.uid, st.gid] : null,
  }
}

function syncDir(dir) {
  let fd
  try {
    fd = fs.openSync(dir, 'r')
    fs.fsyncSync(fd)
  } catch {
    // Windows cannot open a folder; the rename is done either way.
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

async function syncDirAsync(dir) {
  let fh
  try {
    fh = await fs.promises.open(dir, 'r')
    await fh.sync()
  } catch {
    // As in syncDir.
  } finally {
    await fh?.close()
  }
}

/**
 * Writes `data` (text or bytes) to `file` whole. Throws when it could not; the file is then as it was and no temp file
 * stays. Options: `mode` (exact mode of the file), `dirMode` (mode of folders it makes), `mtimeMs` (a time of its own,
 * e.g. an imported note keeps the time it had where it came from).
 */
function writeFileAtomic(file, data, { mode, dirMode, mtimeMs } = {}) {
  file = targetOf(file)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: dirMode })
  let st = null
  try {
    st = fs.statSync(file)
  } catch {}
  const rights = rightsOf(st, mode)
  const tmp = tmpOf(file)
  try {
    // A new file without a mode asked for gets 0o666 less the umask; else the exact mode, set once it is ours alone.
    const fd = fs.openSync(tmp, 'wx', rights.mode === undefined ? 0o666 : 0o600)
    try {
      fs.writeFileSync(fd, data)
      if (rights.owner) fs.fchownSync(fd, ...rights.owner)
      if (rights.mode !== undefined) fs.fchmodSync(fd, rights.mode)
      if (mtimeMs) fs.futimesSync(fd, new Date(mtimeMs), new Date(mtimeMs))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
  syncDir(path.dirname(file))
}

/** writeFileAtomic without blocking: the same rules. */
async function writeFileAtomicAsync(file, data, { mode, dirMode, mtimeMs } = {}) {
  file = await targetOfAsync(file)
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: dirMode })
  const st = await fs.promises.stat(file).catch(() => null)
  const rights = rightsOf(st, mode)
  const tmp = tmpOf(file)
  try {
    const fh = await fs.promises.open(tmp, 'wx', rights.mode === undefined ? 0o666 : 0o600)
    try {
      await fh.writeFile(data)
      if (rights.owner) await fh.chown(...rights.owner)
      if (rights.mode !== undefined) await fh.chmod(rights.mode)
      if (mtimeMs) await fh.utimes(new Date(mtimeMs), new Date(mtimeMs))
      await fh.sync()
    } finally {
      await fh.close()
    }
    await fs.promises.rename(tmp, file)
  } catch (err) {
    await fs.promises.rm(tmp, { force: true })
    throw err
  }
  await syncDirAsync(path.dirname(file))
}

module.exports = { writeFileAtomic, writeFileAtomicAsync }
