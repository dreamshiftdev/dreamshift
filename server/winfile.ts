// A file of a Windows PC, read over the computer channel (the desktop app's `run` and `file.read`): a command's answer
// holds 20 KB and file.read 200 KB of text, so PowerShell writes the file gzip+base64 in parts of 180 KB into a folder
// of its own under %TEMP% (td-import-<token>, the same as the import's read, server/computerimport.ts chunksOf), the
// server reads the parts and deletes the folder. The path goes into the script only as base64 (no quoting of what
// the PC named). Used by the password import (Settings › Passwords, Import from your computer), so a Windows PC
// works there as a Mac or Linux computer does.
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { runOnMac, type MacPurpose, type MacResult } from './macchannel.ts';
import { chunksOf, cleanupPs } from './computerimport.ts';

/** A Windows path a person may name: absolute (C:\…, \\server\share\…) or ~\… / ~/… (their home). */
export const WIN_FILE = /^([a-zA-Z]:[\\/]|\\\\|~[\\/])[^\0\n\r]{1,1000}$/;
/** Taskdesk's own files there (keys, the device's pairing: `.taskdesk`, the app's `%APPDATA%\\Taskdesk` and
 *  `%LOCALAPPDATA%\\taskdesk`) are never read this way; Windows drops trailing dots and spaces of a name, and an 8.3
 *  short name (`TASKDE~1`) could hide one, so neither is taken. The script checks the resolved path again. */
export const OWN_FILES = /(^|[\\/])\.?taskdesk[. ]*([\\/]|$)|~\d/i;
/** The same rule in PowerShell's regex (.NET, case-insensitive with -match). */
const OWN_PS = String.raw`(^|[\\/])\.?taskdesk[. ]*([\\/]|$)|~\d`;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/** The script that puts one file into the parts folder (max bytes; `chunks` line as the import's read). Pure. */
export function readFilePs(token: string, file: string, max: number): string {
  if (!/^[a-f0-9]{16,64}$/.test(token)) throw new Error('bad token');
  if (!WIN_FILE.test(file) || OWN_FILES.test(file)) throw new Error('bad path');
  return `$ErrorActionPreference = 'Stop'
$TAB = [char]9
$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(file)}'))
if ($p -match '^~[\\\\/]') { $p = Join-Path $env:USERPROFILE $p.Substring(2) }
$dir = Join-Path ([IO.Path]::GetTempPath()) 'td-import-${token}'
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { [Console]::Error.WriteLine('not a file'); exit 2 }
$f = Get-Item -LiteralPath $p -Force
if ($f.FullName -match '${OWN_PS}') { [Console]::Error.WriteLine('Taskdesk''s own files stay on the computer'); exit 4 }
if ($f.Length -gt ${Math.floor(max)}) { [Console]::Error.WriteLine('larger than ${Math.round(max / 1024 / 1024)} MB'); exit 3 }
try {
  $bytes = [IO.File]::ReadAllBytes($f.FullName)
  $buf = New-Object IO.MemoryStream
  $gz = New-Object IO.Compression.GZipStream($buf, [IO.Compression.CompressionMode]::Compress)
  $gz.Write($bytes, 0, $bytes.Length)
  $gz.Close()
  $s = [Convert]::ToBase64String($buf.ToArray())
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $size = 180000
  $count = [Math]::Max(1, [Math]::Ceiling($s.Length / $size))
  for ($i = 0; $i -lt $count; $i++) { $o = $i * $size; [IO.File]::WriteAllText((Join-Path $dir ('part' + $i + '.txt')), $s.Substring($o, [Math]::Min($size, $s.Length - $o))) }
  Write-Output ('chunks' + $TAB + $dir + $TAB + $count + $TAB + $s.Length)
} catch {
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
  throw
}
`;
}

/** The script that moves one file to the Recycle Bin (after a full password import). Pure. */
export function recyclePs(file: string): string {
  if (!WIN_FILE.test(file) || OWN_FILES.test(file)) throw new Error('bad path');
  return `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(file)}'))
if ($p -match '^~[\\\\/]') { $p = Join-Path $env:USERPROFILE $p.Substring(2) }
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { exit 2 }
Add-Type -AssemblyName Microsoft.VisualBasic
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile((Get-Item -LiteralPath $p -Force).FullName, 'OnlyErrorDialogs', 'SendToRecycleBin')
`;
}

type Via = { person: string | null; taskId: string; mac: string; by: string; purpose?: MacPurpose; label?: string };

const why = (r: MacResult) => (r.error || r.output || `exit ${r.exitCode}`).trim().split('\n').pop()?.slice(0, 200) ?? `exit ${r.exitCode}`;

/** Runs a script that writes the parts folder, reads the parts back (base64), deletes the folder. */
export async function readParts(v: Via, script: string, token: string): Promise<string> {
  const run = (command: string) => runOnMac(v.person, v.taskId, { command, timeoutMs: 300_000, mac: v.mac, ...(v.purpose ? { purpose: v.purpose } : {}) }, v.by);
  try {
    const r = await run(script);
    const c = r.exitCode === 0 ? chunksOf(r.output, token) : null;
    if (!c) throw new Error(why(r));
    let out = '';
    const sep = c.dir.includes('\\') ? '\\' : '/';
    for (let i = 0; i < c.count; i++) {
      const f = await runOnMac(v.person, v.taskId, { command: '', action: { name: 'file.read', args: { path: `${c.dir}${sep}part${i}.txt` } }, mac: v.mac, ...(v.purpose ? { purpose: v.purpose } : {}) }, v.by);
      if (f.exitCode !== 0) throw new Error(why(f));
      const part = f.output.trim();
      if (!/^[A-Za-z0-9+/=]*$/.test(part)) throw new Error('an unexpected answer');
      out += part;
    }
    if (out.length !== c.length) throw new Error('the read was cut short');
    return out;
  } finally {
    await run(cleanupPs(token)).catch(() => {});
  }
}

/** One file of a Windows PC as bytes (at most `max`). */
export async function readWindowsFile(v: Via, file: string, max: number): Promise<{ name: string; data: Buffer }> {
  const token = randomBytes(12).toString('hex');
  const data = gunzipSync(Buffer.from(await readParts(v, readFilePs(token, file, max), token), 'base64'), { maxOutputLength: max + 1 });
  if (data.length > max) throw new Error('larger than allowed');
  return { name: file.split(/[\\/]/).pop() || 'export', data };
}

/** Moves the file to the Recycle Bin; why not, or null when it went. */
export async function recycleWindowsFile(v: Via, file: string): Promise<string | null> {
  const r = await runOnMac(v.person, v.taskId, { command: recyclePs(file), timeoutMs: 60_000, mac: v.mac, ...(v.purpose ? { purpose: v.purpose } : {}) }, v.by);
  return r.exitCode === 0 ? null : r.exitCode === 2 ? 'not a file' : why(r);
}
