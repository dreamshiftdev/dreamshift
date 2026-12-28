// File previews: Dreamshift serves a task's files itself (HTML, SVG, PDF, images, Markdown, text, a folder's index.html)
// for the preview next to the chat, so an agent needs no port, no dev server and no tunnel to show a page it wrote.
//
// `ui` open_artifact with `path` makes a token for the file's folder (or the folder itself) and opens
// /preview/<token>/<file>. The token is the only key: 128 random bits, kept in <data>/previews.json, one per task and
// folder. Everything under the folder is served, except hidden files and files that look like secrets.
//
// The pages run in a sandbox: HTML and SVG come with `Content-Security-Policy: sandbox …` without allow-same-origin,
// so their scripts run in an opaque origin and cannot reach Dreamshift's API, cookies or storage, though they are
// served from Dreamshift's own address. What they load comes only from this address or a few public libraries
// (`pagePolicy`): a page may read the files next to it, so no picture, style, script or frame of it reaches another host.
// (A page that navigates itself to another address, and WebRTC, are beyond what a page's policy can stop.)
// A small script goes in first (`shimOf`): it gives the page a localStorage in memory (the sandbox has none, and many
// apps stop without it), tells the pane the page's title and address, and runs the element picker when the pane asks
// (web/picker.ts, the same function the desktop app runs in its webview).
// Markdown and plain text are turned into a page here, with only the shim as script. PDF, Word, Excel, PowerPoint and CSV
// files open as a page too (docview.ts).
//
// Multiplayer: a task's files are its owner's. A file is served only when that person's Linux user owns it, or when the
// service copied it here from another computer for this very task, so a token can never show another person's file (the
// service can read some through the people's shared groups). The whole folder is the owner's alone, like Files and
// Changes: a teammate who may read the task gets only the files the agent opened (`opened`), no listing and nothing
// next to them (`previewAccess`).

import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { Marked, type Tokens } from 'marked';
import { urlEnd } from '../web/mdurl.ts';
import { headingCss } from '../shared/contracts/headings.gen.ts';
import { pickInPage } from '../web/picker.ts';
import { quietInPage } from '../web/quiet.ts';
import { DOC_KINDS, LIB_SEGMENT, MAX_DOC, docxPage, documentPage, libFile, pdfPage } from './docview.ts';
import { can, personHome } from './authz.ts';
import type { Ctx } from './ctx.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { DATA_DIR, getEvents, getTask } from './store.ts';
import { dataDirNames } from './datahome.ts';
import { WIDGET_CSP, widgetDoc, type WidgetTheme } from '../web/widget.ts';
import { acceptLanguages, csvText } from '../web/csvtext.ts';

export const LOCAL_BROWSER_PREFIX = '/local-browser/';
export const LEGACY_PREVIEW_PREFIX = '/preview/';
export const isLocalBrowserPath = (p: string) => p.startsWith(LOCAL_BROWSER_PREFIX) || p.startsWith(LEGACY_PREVIEW_PREFIX);
const FILE = () => path.join(DATA_DIR, 'local-browser.json');
const LEGACY_FILE = () => path.join(DATA_DIR, 'previews.json');

/** The file or folder an open_local_browser call names: `path`, a `file://` url, or a bare absolute path given as the url
 *  ("/home/me/x.html"; agents often pass that). An address of Dreamshift's own (`/local-browser/…` or legacy `/preview/…`), `//host` or a web url is no file. */
export function fileTarget(url?: string, p?: string): string | undefined {
  if (p) return p;
  if (!url) return undefined;
  if (url.startsWith('file://')) return url;
  if (url.startsWith('/') && !url.startsWith('//') && !isLocalBrowserPath(url)) return url;
  return undefined;
}

/** `widget`: the root is not a folder but the task's `widget` pages (chat events); its files are `<event id>.widget.html`.
 *  `opened`: the paths under the root the agent opened (`''` the root itself), all a teammate may see of it. */
export type LocalBrowserRoot = { token: string; task: string; owner?: string; root: string; at: number; widget?: true; opened?: string[] };

/** What the asker may see of a root: everything (the task's owner, or single-user), only the opened files (a teammate
 *  who may read the task; the folder's other files are the owner's, like Files), or nothing. */
export type LocalBrowserAccess = boolean | 'opened';
export function localBrowserAccess(ctx: Ctx, root: LocalBrowserRoot): LocalBrowserAccess {
  const t = getTask(root.task);
  if (!t || !can(ctx, t, 'read')) return false;
  return can(ctx, t, 'terminal') ? true : 'opened';
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.htm': 'text/html', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.xhtml': 'application/xhtml+xml',
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.map': 'application/json',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain', '.csv': 'text/csv', '.log': 'text/plain',
};
/** Shown as a page of their own (Markdown rendered, the rest as text). */
const MARKDOWN = new Set(['.md', '.markdown', '.mdx']);
const TEXT = new Set(['.txt', '.log', '.csv', '.tsv', '.diff', '.patch', '.yaml', '.yml', '.toml', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.rb', '.sh', '.swift', '.kt', '.java', '.c', '.h', '.cpp', '.sql']);
/** Pages that can run scripts: served in the sandbox, with the shim. */
const ACTIVE = new Set(['text/html', 'image/svg+xml', 'application/xml', 'application/xhtml+xml']);

/** A file that is never served, wherever it is: hidden files and folders, keys, env files, credentials. */
export function secretName(rel: string): boolean {
  return rel.split('/').some(
    (seg) =>
      seg.startsWith('.') ||
      /^(id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks|kdbx|keychain(-db)?|sqlite3?|db|gpg|asc|ovpn|tfstate|tfvars|tfstate\.backup|htpasswd|netrc)|credentials.*|secrets?(\..*)?|.*\.env|env\.local|service[-_]?account.*\.json|wp-config\.php|kubeconfig|node_modules)$/i.test(seg),
  );
}

/** Throws with a sentence for the agent when a file's own name looks hidden or secret. */
export function refuseSecret(name: string) {
  if (secretName(name)) throw new Error(`${name} looks like a hidden or secret file; it is not shown in the local browser.`);
}

/** Folders too wide to share as a root: /, a home, the data folder. Their files are shown from their own folder. */
export function tooWide(dir: string, homes: string[]): boolean {
  const d = path.resolve(dir);
  return d === path.parse(d).root || homes.some((h) => path.resolve(h) === d) || dataDirNames(DATA_DIR).some((r) => d === r || d.startsWith(r + path.sep));
}

let cache: LocalBrowserRoot[] | null = null;
function load(): LocalBrowserRoot[] {
  if (cache) return cache;
  for (const p of [FILE(), LEGACY_FILE()]) {
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown;
      cache = Array.isArray(raw) ? (raw as LocalBrowserRoot[]).filter((r) => r && typeof r.token === 'string' && typeof r.root === 'string') : [];
      return cache;
    } catch {
      // try next
    }
  }
  cache = [];
  return cache;
}
function save(list: LocalBrowserRoot[]) {
  cache = list;
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}
/** Tests: forget the cached list (another data folder). */
export function resetLocalBrowser() {
  cache = null;
}

const MAX_ROOTS = 500;
const MAX_OPENED = 100;

const isPermError = (e: unknown): boolean => {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  return code === 'EACCES' || code === 'EPERM';
};

/** Whether an EACCES/EPERM on `abs` happened inside the task owner's own home or per-account folder without crossing a
 *  symlink (so private 0700 folders like `~/.claude` or `/var/lib/taskdesk-accounts/<user>/…` get a clear permission
 *  error instead of "does not exist", while paths in another person's home stay indistinguishable from missing ones). */
function ownPermError(abs: string, task: { owner?: string; home?: string }): boolean {
  if (!isMultiplayer()) return true;
  const p = task.owner ? getPerson(task.owner) : undefined;
  if (!p) return false;
  const roots = [personHome(p), path.resolve('/var/lib/taskdesk-accounts', p.linuxUser)];
  if (task.home) roots.push(path.resolve(task.home));
  const root = roots.find((r) => abs === r || abs.startsWith(r + path.sep));
  if (!root) return false;
  try {
    if (fs.lstatSync(root).isSymbolicLink()) return false;
  } catch (e) {
    return isPermError(e);
  }
  const rel = path.relative(root, abs);
  let cur = root;
  for (const seg of rel ? rel.split(path.sep) : []) {
    cur = path.join(cur, seg);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return false;
    } catch (e) {
      return isPermError(e);
    }
  }
  return true;
}

/**
 * The local browser address of a file or folder for a task: `/local-browser/<token>/<path>`. A file's folder becomes the root,
 * so its pictures, styles and scripts load too; a folder opens its index.html (or a list of its files).
 * Throws with a sentence for the agent when the path cannot be shown.
 */
export function localBrowserUrlFor(task: { id: string; owner?: string; cwd: string; home?: string }, file: string, homes: string[] = []): string {
  // A plain path: `file://` links are turned into one by `sourcePath` (tools.ts) before they get here.
  // `~/…` is the task owner's home, as in a shell (not a folder named `~` in the task's folder).
  const abs = path.resolve(task.cwd || '/', task.home ? file.replace(/^~(?=\/|$)/, task.home) : file);
  let real: string;
  try {
    real = fs.realpathSync(abs);
  } catch (e) {
    if (isPermError(e) && ownPermError(abs, task)) {
      throw new Error(`${abs} is not readable by the Dreamshift service (a parent folder is private, mode 0700). Save files for the local browser in the chat's workspace folder, or use the widget tool.`);
    }
    throw new Error(`${abs} does not exist.`);
  }
  const st = fs.statSync(real);
  // Multiplayer: only the owner's own files and this task's copies; the same answer as for a missing one (no probing of other homes).
  if (!ownedByOwner(st, real, { owner: task.owner, task: task.id })) throw new Error(`${abs} does not exist.`);
  try {
    fs.accessSync(real, st.isDirectory() ? fs.constants.R_OK | fs.constants.X_OK : fs.constants.R_OK);
  } catch (e) {
    if (isPermError(e)) {
      throw new Error(`${abs} is not readable by the Dreamshift service (check file permissions, e.g. chmod g+r, or save in the chat's workspace folder).`);
    }
    throw new Error(`${abs} does not exist.`);
  }
  let root = st.isDirectory() ? real : path.dirname(real);
  let entry = st.isDirectory() ? '' : path.basename(real);
  if (tooWide(root, homes)) {
    if (st.isDirectory()) throw new Error(`${real} is too wide to share as a whole; open a file in it, or a folder below it.`);
    // A single file right in a home or /: shown alone, from a root of its own name (nothing else of the folder).
    root = real;
    entry = path.basename(real);
  }
  const rel = entry;
  refuseSecret(rel);
  const list = load();
  let hit = list.find((r) => r.task === task.id && r.root === root);
  if (!hit) {
    hit = { token: crypto.randomBytes(16).toString('base64url'), task: task.id, ...(task.owner ? { owner: task.owner } : {}), root, at: Date.now() };
    list.push(hit);
  } else hit.at = Date.now();
  const tail = root === real && !st.isDirectory() ? '' : rel.split('/').map(encodeURIComponent).join('/');
  const opened = root === real && !st.isDirectory() ? '' : rel;
  hit.opened = [opened, ...(hit.opened ?? []).filter((o) => o !== opened)].slice(0, MAX_OPENED);
  save(list.sort((a, b) => b.at - a.at).slice(0, MAX_ROOTS));
  return `${LOCAL_BROWSER_PREFIX}${hit.token}/${tail}`;
}

/** The local browser address of one `widget` page of a task (a chat event of act `widget`): `/local-browser/<token>/<id>.widget.html`,
 *  one token per task, so the page shows in the side panel and the local browser's page list like a file the agent opened. */
export function widgetLocalBrowserUrl(task: { id: string; owner?: string }, eventId: string): string {
  const list = load();
  const root = `widget:${task.id}`;
  let hit = list.find((r) => r.task === task.id && r.widget && r.root === root);
  if (!hit) {
    hit = { token: crypto.randomBytes(16).toString('base64url'), task: task.id, ...(task.owner ? { owner: task.owner } : {}), root, at: Date.now(), widget: true };
    list.push(hit);
  } else hit.at = Date.now();
  save(list.sort((a, b) => b.at - a.at).slice(0, MAX_ROOTS));
  return `${LOCAL_BROWSER_PREFIX}${hit.token}/${encodeURIComponent(eventId)}.widget.html`;
}

/** A widget page has no app around it to read colors from: the light theme's values (web/Widget.tsx `theme`). */
const WIDGET_THEME: WidgetTheme = { ink: '#1c1917', muted: '#5c554f', line: '#e7e4de', surface: '#fff', soft: '#f4f3ef', accent: '#4a5f7a', add: '#15803d', del: '#b42318', font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif', dark: false };

/** The page of a widget root's `<event id>.html`: the widget's own document (its CSP blocks every request) with the
 *  local browser's shim (title, picker). Null when the event is not a widget of that task (or is rewound). */
export function widgetPage(root: LocalBrowserRoot, rel: string): string | null {
  const m = /^([\w-]{1,64})\.widget\.html$/.exec(rel);
  if (!root.widget || !m) return null;
  const ev = getEvents(root.task).find((e) => e.id === m[1]) as { kind: string; act?: string; html?: string } | undefined;
  if (!ev || ev.kind !== 'activity' || ev.act !== 'widget' || typeof ev.html !== 'string') return null;
  return withShim(widgetDoc(ev.html, m[1], WIDGET_THEME), shimOf());
}

/** Drops the tokens of tasks that are gone (deleted). */
export function forgetLocalBrowser(taskId: string) {
  const list = load();
  const rest = list.filter((r) => r.task !== taskId);
  if (rest.length !== list.length) save(rest);
}

export type Resolved =
  /** `fd`: the file opened once, checked as opened; read only through it (the caller closes it). */
  | { kind: 'file'; file: string; fd: number; size: number; root: LocalBrowserRoot; rel: string }
  | { kind: 'dir'; dir: string; root: LocalBrowserRoot; rel: string }
  | { kind: 'missing' };

/** The file a /local-browser/ (or legacy /preview/) address names, after every check, or missing (one answer for all refusals: 404). */
export function resolveLocalBrowser(pathname: string): Resolved {
  const m = /^\/(?:local-browser|preview)\/([\w-]{16,40})(?:\/(.*))?$/.exec(pathname);
  // A slash or backslash written as %2F or %5C: a folder in the file's name, not in its address (what the page may
  // read goes by the folder of its address, readScope).
  if (!m || /%(?:2f|5c)/i.test(m[2] ?? '')) return { kind: 'missing' };
  const root = load().find((r) => r.token === m[1]);
  // A widget root has no folder behind it (serveLocalBrowser answers its pages itself).
  if (!root || root.widget) return { kind: 'missing' };
  let rel: string;
  try {
    rel = decodeURIComponent(m[2] ?? '');
  } catch {
    return { kind: 'missing' };
  }
  if (rel.includes('\0') || rel.split('/').includes('..') || secretName(rel)) return { kind: 'missing' };
  // A name the clients take for a widget's page (`isWidgetPreview` in web/framehost.ts), which has a root of its own:
  // a file of a folder by that name would show without the frame page.
  if (/^[\w-]{1,64}\.widget\.html$/.test(rel)) return { kind: 'missing' };
  let realRoot: string;
  let file: string;
  try {
    realRoot = fs.realpathSync(root.root);
    file = fs.realpathSync(path.join(realRoot, rel));
  } catch {
    return { kind: 'missing' };
  }
  if (!inside(realRoot, file)) return { kind: 'missing' };
  let fd: number;
  try {
    // O_NONBLOCK: a named pipe (FIFO) would block the open, and with it the whole service, until something writes to it;
    // so it opens at once and the type check below refuses it.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch {
    return { kind: 'missing' };
  }
  // Check what was opened, not what the name points to by now (a folder on the way may have been swapped for a link
  // since the realpath): its owner and type from the open file, and on Linux its real place from /proc.
  let keep = false;
  try {
    const st = fs.fstatSync(fd);
    const opened = process.platform === 'linux' ? fs.readlinkSync(`/proc/self/fd/${fd}`) : file;
    if (!ownedByOwner(st, opened, root)) return { kind: 'missing' };
    if (!inside(realRoot, opened)) return { kind: 'missing' };
    if (st.isDirectory()) return { kind: 'dir', dir: opened, root, rel };
    if (!st.isFile()) return { kind: 'missing' };
    keep = true;
    return { kind: 'file', file: opened, fd, size: st.size, root, rel };
  } catch {
    return { kind: 'missing' };
  } finally {
    if (!keep) fs.closeSync(fd);
  }
}

/** Whether `file` is the root or below it, and no part of it below the root (or the root's own name, when the root is
 *  a single file) looks like a secret. */
function inside(realRoot: string, file: string): boolean {
  if (file !== realRoot && !file.startsWith(realRoot + path.sep)) return false;
  const rel = file === realRoot ? path.basename(file) : path.relative(realRoot, file).split(path.sep).join('/');
  return !secretName(rel);
}

/** Multiplayer: only files of the task's owner (their home's owner), and the copies made for this very task from another
 *  computer: the service writes those, so they are its own. `real`: the file's real path. Elsewhere every file the
 *  service can read. */
function ownedByOwner(st: fs.Stats, real: string, root: { owner?: string; task: string }): boolean {
  if (!isMultiplayer()) return true;
  const p = root.owner ? getPerson(root.owner) : undefined;
  if (!p) return false;
  try {
    return fs.statSync(personHome(p)).uid === st.uid || path.dirname(real) === fs.realpathSync(path.join(DATA_DIR, 'uploads', 'places', root.task));
  } catch {
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The first script of every served page: storage in memory (the sandbox has none), the page's title and address
 * for the pane, the element picker on the pane's request, and quiet while the pane is hidden (web/quiet.ts: its
 * sound pauses), and says it again when the pane asks (`hello`: the pane's proof that the page arrived, web/framecheck.ts).
 * It talks only to its parent window. (Anyone who
 * frames the page needs its token; what it hears is the page's own title, address and the elements picked in it.)
 */
export function shimOf(): string {
  const pick = pickInPage.toString();
  const quiet = quietInPage.toString();
  return `<script>(function(){
function mem(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(_){}}});
try{document.cookie}catch(e){try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(_){}}
function say(m){try{window.parent.postMessage(Object.assign({taskdesk:1},m),"*")}catch(e){}}
var S=(location.pathname.match(/^\\/(?:local-browser|preview)\\/[\\w-]{16,40}\\//)||[])[0];
addEventListener("click",function(e){
  if(!e.isTrusted||!S||!e.target||!e.target.closest)return;
  var a=e.target.closest("a[href],area[href]");if(!a||a.hasAttribute("download"))return;
  var h=a.href&&a.href.baseVal!==undefined?a.href.baseVal:a.href,u;try{u=new URL(h,location.href)}catch(_){return}
  if(u.protocol==="javascript:")return;
  if((u.origin===location.origin&&u.pathname.indexOf(S)===0)||window.parent===window){a.setAttribute("target","_self");return}
  e.preventDefault();say({kind:"open",url:u.href});
},true);
if(window.parent===window)return;
var P=${pick};
var Q=${quiet};
var last="";function info(){var k=document.title+"\\n"+location.href;if(k===last)return;last=k;say({kind:"page",title:document.title,url:location.href})}
addEventListener("DOMContentLoaded",info);addEventListener("load",function(){last="";info()});addEventListener("hashchange",info);
new MutationObserver(function(){info()}).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributeFilter:["title"]});
addEventListener("message",function(e){
  if(e.source!==window.parent||!e.data||e.data.taskdesk!==1)return;
  var d=e.data;
  if(d.kind==="pick"){Promise.resolve(P(d.opts||{})).then(function(p){say({kind:"picked",id:d.id,pick:p})},function(){say({kind:"picked",id:d.id,pick:null})})}
  else if(d.kind==="stop"){try{P({stop:true})}catch(_){}}
  else if(d.kind==="focus"){try{window.focus()}catch(_){}}
  else if(d.kind==="quiet"){try{Q(!!d.on)}catch(_){}}
  else if(d.kind==="hello"){last="";info()}
});
})();</script>`;
}

/** Puts the shim first into an HTML page (before the page's own scripts), whatever shape its head has. */
export function withShim(html: string, shim: string): string {
  // [^<>]: a page full of '<head' without a closing '>' stays linear (each try stops at the next '<').
  const m = /<head\b[^<>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + shim + html.slice(m.index + m[0].length);
  const h = /<html\b[^<>]*>/i.exec(html);
  if (h) return html.slice(0, h.index + h[0].length) + shim + html.slice(h.index + h[0].length);
  const d = /<!doctype\b[^<>]*>/i.exec(html);
  if (d) return html.slice(0, d.index + d[0].length) + shim + html.slice(d.index + d[0].length);
  return shim + html;
}

const PAGE_CSS = `body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#1d1d1f;max-width:860px;margin:32px auto;padding:0 24px}
pre,code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}pre{background:#f5f5f7;padding:14px 16px;border-radius:8px;overflow:auto}
:not(pre)>code{background:#f2f2f4;padding:1px 5px;border-radius:4px}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}
a{color:#2f6feb}${headingCss()}blockquote{margin:0;padding-left:14px;border-left:3px solid #ddd;color:#555}
ul.files{list-style:none;padding:0}ul.files li{padding:4px 0;border-bottom:1px solid #eee}
@media (prefers-color-scheme:dark){body{background:#1c1c1e;color:#eee}pre,:not(pre)>code{background:#2c2c2e}td,th{border-color:#444}ul.files li{border-color:#333}}`;

function page(title: string, body: string, shim: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${shim}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${body}</body></html>`;
}

// Raw HTML in Markdown is shown as text: the page gets no markup (or scripts) the file did not mean as Markdown.
const md2html = new Marked({ gfm: true, renderer: { html: ({ text }: { text: string }) => esc(text) } }, urlEnd); // bare links end as in the chat

/** How deep lists and quotes may nest, counted per line from its leading `>`s, list markers and indent (two columns a
 *  level, so it counts high rather than low). marked recurses once a level: thousands overflow the stack, and its time
 *  grows much faster than the text (1,000 nested items took 45 s); real files stay far below this. */
const MAX_MD_NESTING = 40;
/** marked's time for one paragraph inside a list item grows with the square of its lines (8,000 lines took 1.5 s,
 *  50,000 minutes). Each such line adds the length of its paragraph so far; past this sum the file shows as text. */
const MAX_MD_LIST_WORK = 4_000_000;

/** Whether a Markdown text would take marked too long (or overflow its stack): a cheap pass over the lines before it
 *  is parsed, so the service never stalls on one file. Lines inside a fenced block count as well; a file past a limit
 *  only shows as plain text. Tested in `server/localbrowser.test.ts`. */
export function markdownTooHeavy(md: string): boolean {
  let inList = false;
  let afterBlank = false;
  let run = 0;
  let work = 0;
  let start = 0;
  while (start <= md.length) {
    let next = md.indexOf('\n', start);
    if (next < 0) next = md.length;
    // A Windows line end's \r is not part of the line.
    const end = next > start && md.charCodeAt(next - 1) === 13 ? next - 1 : next;
    let i = start;
    let cols = 0;
    let quotes = 0;
    let markers = 0;
    let indent = 0;
    for (;;) {
      const c = md.charCodeAt(i);
      if (c === 32) cols++;
      else if (c === 9) cols += 4;
      else if (c === 62 /* > */) {
        quotes++;
        indent = 0;
      } else {
        // A list marker: -, * or + or up to nine digits and . or ), then a space, a tab or the end of the line.
        let j = i;
        if (c === 45 || c === 42 || c === 43) j++;
        else {
          while (j < end && j - i < 9 && md.charCodeAt(j) >= 48 && md.charCodeAt(j) <= 57) j++;
          if (j > i && (md.charCodeAt(j) === 46 || md.charCodeAt(j) === 41)) j++;
          else j = i;
        }
        const after = md.charCodeAt(j);
        if (j === i || !(j === end || after === 32 || after === 9)) break;
        markers++;
        i = j;
        continue;
      }
      if (c === 32 || c === 9) indent++;
      i++;
    }
    if (quotes + markers > 0 && quotes + markers + Math.floor(cols / 2) > MAX_MD_NESTING) return true;
    if (i >= end && markers === 0) {
      // A blank line (or only `>`s): the paragraph ends, the list may go on.
      run = 0;
      afterBlank = true;
    } else {
      if (markers > 0) {
        inList = true;
        run = 0;
      } else if (afterBlank && indent === 0) inList = false;
      if (inList) {
        run++;
        work += run;
        if (work > MAX_MD_LIST_WORK) return true;
      }
      afterBlank = false;
    }
    start = next + 1;
  }
  return false;
}

/** A Markdown file as a page. Raw HTML in it is shown as text, so the page stays without scripts of its own. A file
 *  marked would take too long on, or fails on, shows as text instead (`markdownTooHeavy`). */
export function markdownPage(name: string, md: string, shim: string): string {
  if (markdownTooHeavy(md)) return textPage(name, md, shim);
  let tokens: ReturnType<typeof md2html.lexer>;
  let html: string;
  try {
    tokens = md2html.lexer(md);
    html = md2html.parser(tokens);
  } catch {
    // Whatever marked throws on (a RangeError from a nesting the guard missed): the text, never a dead request.
    return textPage(name, md, shim);
  }
  // The title is the page's first h1, read from the same tokens: a `# comment` in a code block is code, not a heading.
  const h1 = tokens.find((t): t is Tokens.Heading => t.type === 'heading' && t.depth === 1);
  const title = h1?.text.trim() || name;
  return page(title, html, shim);
}

/** Video and sound files the pane shows in a player of its own (`mediaPage`). */
const MEDIA_KIND: Record<string, 'video' | 'audio'> = { '.mp4': 'video', '.webm': 'video', '.mov': 'video', '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio', '.m4a': 'audio' };

/** A video or sound file in a player: controls, no autoplay; the file itself comes from `?raw=1`. */
export function mediaPage(name: string, kind: 'video' | 'audio', shim: string, alone = false): string {
  const src = alone ? '?raw=1' : `${encodeURIComponent(name)}?raw=1`;
  const player = kind === 'video' ? `<video controls playsinline preload="metadata" src="${esc(src)}" style="max-width:100%;max-height:80vh"></video>` : `<audio controls preload="metadata" src="${esc(src)}" style="width:100%"></audio>`;
  return page(name, `<h1>${esc(name)}</h1>${player}`, shim);
}

export function textPage(name: string, text: string, shim: string): string {
  return page(name, `<pre>${esc(text)}</pre>`, shim);
}

export function listPage(rel: string, names: { name: string; dir: boolean }[], shim: string): string {
  const items = names.map((n) => `<li><a href="${encodeURIComponent(n.name)}${n.dir ? '/' : ''}">${esc(n.name)}${n.dir ? '/' : ''}</a></li>`).join('');
  return page(rel || 'Files', `<h1>${esc(rel || 'Files')}</h1><ul class="files">${items || '<li>Empty</li>'}</ul>`, shim);
}

/** The public libraries a page may load scripts, styles, fonts and pictures from, so mockups keep their CDN look.
 *  Only hosts that serve published packages and fonts and fetch nothing else on a page's behalf (no image proxy that
 *  takes any address: such a host would carry a file's text to wherever that address points). Public hit counts
 *  (jsDelivr's stats per version and file) stay a slow counting signal for a package's publisher. */
export const PAGE_CDNS = ['https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://cdnjs.cloudflare.com', 'https://cdn.tailwindcss.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://rsms.me'].join(' ');

/** The sandbox of a page and of the frame around it (`framePage`): no popups (a link that opens a new window opens
 *  in place, or outside on a click: the shim), no top-level navigation, no origin of its own. */
const PAGE_SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock';

/** What a page's sandbox lets it load. A page's scripts may read the folder's files, so everything it loads
 *  (fetches, sockets, forms, frames, workers, media, and also pictures, styles, fonts and scripts, whose address could
 *  carry a file's text) comes from this address, `data:`/`blob:` or `PAGE_CDNS` only; `default-src` covers every
 *  kind not named. `shimHash`: a page made here (Markdown, text, a folder's list, a player), whose only script is the
 *  shim, allowed by its hash: nothing else runs there (no inline script, no `javascript:` link), so its pictures may
 *  come from anywhere (badges in a README). Where the page itself may go is each client's rule
 *  (electron/pagenav.cjs, web/pagenav.cases.json) and the frame around it in a browser (`framePage`). */
export function pagePolicy(shimHash?: string): string {
  const own = "'self' data: blob:";
  return [
    PAGE_SANDBOX,
    `default-src ${own}`,
    shimHash ? `script-src '${shimHash}'` : `script-src ${own} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${PAGE_CDNS}`,
    `style-src ${own} 'unsafe-inline' ${PAGE_CDNS}`,
    `font-src ${own} ${PAGE_CDNS}`,
    `img-src ${own} ${shimHash ? 'https:' : PAGE_CDNS}`,
    `connect-src ${own}`,
    `worker-src ${own}`,
    "form-action 'self'",
    "base-uri 'self'",
  ].join('; ');
}
const SANDBOX = pagePolicy();

/** A path for a policy: each part encoded again, so a folder's name cannot end or split the policy (`;`, `,`, a space). */
const policyPath = (p: string) =>
  p
    .split('/')
    .map((part) => {
      let d = part;
      try {
        d = decodeURIComponent(part);
      } catch {
        // kept as it came
      }
      return encodeURIComponent(d).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    })
    .join('/');

/** A second policy beside the page's own (both in one header, a comma between them), for the page at `pathname`: its scripts read (fetch, XHR, sockets, JSON
 *  modules) only its own folder and below, and the document viewers' files. The host is any (`*:*`) because a client
 *  reaches this server by its own name; the first policy keeps every read on this address ('self'), and a read must
 *  pass both. */
export function readScope(pathname: string): string {
  const m = /^\/(local-browser|preview)\/([\w-]{16,40})\//.exec(pathname);
  if (!m) return "connect-src 'none'";
  const dir = pathname.slice(0, pathname.lastIndexOf('/') + 1);
  // Both schemes written out: a source without one is matched against the scheme of the page or worker it protects
  // (the PDF viewer's worker starts from a `data:` address).
  const at = (p: string) => `http://*:*${p} https://*:*${p}`;
  const sockets = (p: string) => `ws://*:*${p} wss://*:*${p}`;
  // A form sends only to the page's own token too (a phone shows the page without the frame page around it).
  const own = `/${m[1]}/${m[2]}/`;
  return `connect-src ${at(policyPath(dir))} ${sockets(policyPath(dir))} ${at(`${own}${LIB_SEGMENT}`)}; form-action ${at(own)}`;
}
let madeSandbox = '';
/** The policy of a page made here: the shim by its hash (`shimOf` is the same for the life of the process). */
export function madePagePolicy(): string {
  if (!madeSandbox) {
    const js = /^<script>([\s\S]*)<\/script>$/.exec(shimOf())![1]!;
    madeSandbox = pagePolicy(`sha256-${crypto.createHash('sha256').update(js).digest('base64')}`);
  }
  return madeSandbox;
}

/** The frame's own script: it passes the pane's words to the page and the page's words to the pane (the shim talks
 *  to its parent, which is this frame), and says when the page in it loaded again (the pane sees only the frame's
 *  first load). Only messages of the shim's kind, only between those two. */
const RELAY = `(function(){var f=document.getElementById("f"),n=0;addEventListener("message",function(e){var d=e.data;if(!d||d.taskdesk!==1)return;if(e.source===parent){if(f.contentWindow)f.contentWindow.postMessage(d,"*")}else if(e.source===f.contentWindow)parent.postMessage(d,"*")});f.addEventListener("load",function(){if(n++)parent.postMessage({taskdesk:1,kind:"load"},"*")})})();`;
const RELAY_HASH = `'sha256-${crypto.createHash('sha256').update(RELAY).digest('base64')}'`;
/** The name of the frame page under a token's viewer files (`/local-browser/<token>/_dreamshift/frame.html?u=<path>`). */
export const FRAME_PAGE = 'frame.html';

/**
 * The frame a browser shows a page of a task's files in (web/framehost.ts `frameWrap`): the page loads in an iframe
 * of this one, whose `frame-src` keeps it at its own token: a page that sends its own frame elsewhere (a script, a
 * refresh, a form) goes nowhere, since a frame's navigations follow the policy of the page around it. `u`: the
 * page's path, below the same token; anything else is null (not found).
 */
export function framePage(pathname: string, u: string | null): { html: string; csp: string } | null {
  const m = /^\/(local-browser|preview)\/([\w-]{16,40})\//.exec(pathname);
  if (!m || !u) return null;
  const scope = m[0];
  if (!u.startsWith(scope) || u.startsWith(scope + LIB_SEGMENT) || /[\0\s\\]/.test(u)) return null;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body,iframe{margin:0;border:0;padding:0;width:100%;height:100%;display:block;overflow:hidden}</style></head><body><iframe id="f" title="" src="${esc(u)}" allow="clipboard-write; fullscreen" allowfullscreen></iframe><script>${RELAY}</script></body></html>`;
  // Two policies in one header (a comma between them): a load must pass both.
  const csp = `${PAGE_SANDBOX}; default-src 'none'; style-src 'unsafe-inline'; script-src ${RELAY_HASH}; frame-src 'self'; base-uri 'none'; form-action 'none', frame-src *:*${policyPath(scope)}`;
  return { html, csp };
}

function headers(type: string, active: boolean, pathname = ''): Record<string, string> {
  return {
    'content-type': /^text\/|json|xml|javascript/.test(type) ? `${type}; charset=utf-8` : type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache',
    'referrer-policy': 'no-referrer',
    // The sandboxed page has no origin of its own ("null"): its fetches of its own files are cross-origin.
    'access-control-allow-origin': '*',
    // No lookups of names the page only mentions (a link's host could carry a file's text to a name server).
    ...(active ? { 'content-security-policy': `${SANDBOX}, ${readScope(pathname)}`, 'x-dns-prefetch-control': 'off' } : {}),
  };
}

const MAX_RENDER = 2 * 1024 * 1024;

function documentPageTooBig(name: string, shim: string): string {
  return page(name, `<p>${esc(name)} is too big to show here. <a href="?raw=1" download="${esc(name)}">Download</a></p>`, shim);
}

/** Answers a /local-browser/ (or legacy /preview/) request. The caller has checked the Host; `allow` says whether the asker may see the
 *  task's files (the web: whoever may read the task; the phone listener checks its own way). */
export function serveLocalBrowser(req: http.IncomingMessage, res: http.ServerResponse, url: URL, allow: (root: LocalBrowserRoot) => LocalBrowserAccess = () => true) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const notFound = () => res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end('Not found');
  // The document viewers' own files (pdf.js, docx-preview), under the local browser's token so every client loads them its own way.
  // _taskdesk: the segment before the rename, still served until 2027-06-30 (a viewer opened before an update loads its files there).
  const lib = /^\/(?:local-browser|preview)\/([\w-]{16,40})\/_(?:dreamshift|taskdesk)\/(.+)$/.exec(url.pathname);
  if (lib) {
    const root = load().find((x) => x.token === lib[1]);
    if (lib[2] === FRAME_PAGE) {
      const f = root && !root.widget && allow(root) ? framePage(url.pathname, url.searchParams.get('u')) : null;
      if (!f) return void notFound();
      const buf = Buffer.from(f.html);
      res.writeHead(200, { ...headers('text/html', false), 'content-security-policy': f.csp, 'content-length': String(buf.length) });
      res.end(req.method === 'HEAD' ? undefined : buf);
      return;
    }
    const file = root && allow(root) ? libFile(lib[2]!) : null;
    if (!file) return void notFound();
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const body = fs.readFileSync(file);
    res.writeHead(200, { ...headers(type, false), 'cache-control': 'max-age=86400', 'content-length': String(body.length) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  // A widget page (no file behind it): only scripts in the sandbox, and the widget's CSP, so it sends nothing out.
  const w = /^\/(?:local-browser|preview)\/([\w-]{16,40})\/(.*)$/.exec(url.pathname);
  const wroot = w ? load().find((x) => x.token === w[1] && x.widget) : undefined;
  if (wroot) {
    let rel = '';
    try {
      rel = decodeURIComponent(w![2] ?? '');
    } catch {
      // a bad address: not found
    }
    const html = allow(wroot) ? widgetPage(wroot, rel) : null;
    if (html === null) return void notFound();
    const buf = Buffer.from(html);
    res.writeHead(200, { ...headers('text/html', false), 'content-security-policy': `sandbox allow-scripts allow-modals allow-downloads; ${WIDGET_CSP}`, 'content-length': String(buf.length) });
    res.end(req.method === 'HEAD' ? undefined : buf);
    return;
  }
  let r = resolveLocalBrowser(url.pathname);
  const access = r.kind === 'missing' ? false : allow(r.root);
  // A teammate: only what the agent opened (a folder's index page, never its list), nothing next to it.
  if (r.kind !== 'missing' && (!access || (access === 'opened' && !(r.root.opened ?? []).includes(r.rel.replace(/\/$/, ''))))) {
    if (r.kind === 'file') fs.closeSync(r.fd);
    r = { kind: 'missing' };
  }
  if (r.kind === 'missing') return void notFound();
  const shim = shimOf();
  const send = (type: string, body: string, csp = SANDBOX) => {
    const buf = Buffer.from(body);
    res.writeHead(200, { ...headers(type, true), 'content-security-policy': `${csp}, ${readScope(url.pathname)}`, 'content-length': String(buf.length) });
    res.end(req.method === 'HEAD' ? undefined : buf);
  };
  if (r.kind === 'dir') {
    // A folder without a slash: its files' relative links need one.
    if (!url.pathname.endsWith('/')) {
      res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end();
      return;
    }
    // Its index page goes through every check of a file of its own.
    for (const n of ['index.html', 'index.htm']) {
      const index = resolveLocalBrowser(url.pathname + n);
      if (index.kind === 'file') return sendFile(req, res, index, shim, url.pathname);
    }
    if (access === 'opened') return void notFound();
    let names: { name: string; dir: boolean }[] = [];
    try {
      names = fs
        .readdirSync(r.dir, { withFileTypes: true })
        .filter((d) => !secretName(d.name))
        .map((d) => ({ name: d.name, dir: d.isDirectory() }))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    } catch {
      // unreadable: an empty list
    }
    return send('text/html', listPage(r.rel.replace(/\/$/, ''), names, shim), madePagePolicy());
  }
  const ext = path.extname(r.file).toLowerCase();
  const dest = req.headers['sec-fetch-dest'];
  // Documents as a page when opened as a page; ?raw=1 (Download, the PDF viewer's own fetch) gets the file itself.
  const doc = DOC_KINDS[ext];
  if (doc && url.searchParams.get('raw') !== '1' && (!dest || dest === 'iframe' || dest === 'document')) {
    const name = path.basename(r.file);
    const token = r.root.token;
    if (doc === 'pdf' || doc === 'docx') {
      fs.closeSync(r.fd);
      // Below the address it was asked at: the phone apps up to 0.5.0 load nothing outside /preview/.
      const lib = `${url.pathname.startsWith(LEGACY_PREVIEW_PREFIX) ? LEGACY_PREVIEW_PREFIX : LOCAL_BROWSER_PREFIX}${token}/${LIB_SEGMENT}`;
      return send('text/html', doc === 'pdf' ? pdfPage(name, lib, shim, r.size) : docxPage(name, lib, shim, r.size));
    }
    if (r.size > MAX_DOC) {
      fs.closeSync(r.fd);
      return send('text/html', documentPageTooBig(name, shim));
    }
    let buf: Buffer;
    try {
      buf = fs.readFileSync(r.fd);
    } finally {
      fs.closeSync(r.fd);
    }
    documentPage(doc, name, buf, shim, acceptLanguages(req.headers['accept-language'])).then(
      (html) => send('text/html', html),
      () => notFound(),
    );
    return;
  }
  // A video or a sound as a page with a player that does not start by itself (the browser's own media page plays at
  // once, also in a hidden pane after a restart) and has the shim, so a hidden pane can pause it.
  const media = MEDIA_KIND[ext];
  if (media && url.searchParams.get('raw') !== '1' && (!dest || dest === 'iframe' || dest === 'document')) {
    fs.closeSync(r.fd);
    return send('text/html', mediaPage(path.basename(r.file), media, shim, !r.rel), madePagePolicy());
  }
  // Code and text as a readable page when opened as a page; ?raw=1 and a page's own fetch get the file itself.
  if (url.searchParams.get('raw') !== '1' && (MARKDOWN.has(ext) || TEXT.has(ext)) && r.size <= MAX_RENDER && (!dest || dest === 'iframe' || dest === 'document')) {
    let text: string;
    try {
      // The same rule as the CSV preview and the to-do import (web/csvtext.ts): a byte order mark picks UTF-8 or UTF-16
      // (what Windows PowerShell writes for `>`) and is dropped, so `# Title` stays a heading; without one, valid UTF-8
      // is UTF-8 and anything else Windows-1252 (an old Windows editor's ü and €).
      text = csvText(fs.readFileSync(r.fd));
    } finally {
      fs.closeSync(r.fd);
    }
    return send('text/html', MARKDOWN.has(ext) ? markdownPage(path.basename(r.file), text, shim) : textPage(path.basename(r.file), text, shim), madePagePolicy());
  }
  return sendFile(req, res, r, shim, url.pathname);
}

/** Sends an opened file (and closes it). */
function sendFile(req: http.IncomingMessage, res: http.ServerResponse, f: { file: string; fd: number; size: number }, shim: string, pathname: string) {
  const ext = path.extname(f.file).toLowerCase();
  const type = MIME[ext] ?? (TEXT.has(ext) || MARKDOWN.has(ext) ? 'text/plain' : 'application/octet-stream');
  const active = ACTIVE.has(type);
  const size = f.size;
  const stream = (start: number, end: number) => {
    if (req.method === 'HEAD' || size === 0) {
      fs.closeSync(f.fd);
      return void res.end();
    }
    pipeline(fs.createReadStream('', { fd: f.fd, start, end, autoClose: true }), res, () => {});
  };
  if (type === 'text/html' && size <= MAX_RENDER) {
    let html: string;
    try {
      html = fs.readFileSync(f.fd, 'utf8');
    } finally {
      fs.closeSync(f.fd);
    }
    const body = Buffer.from(withShim(html, shim));
    res.writeHead(200, { ...headers(type, true, pathname), 'content-length': String(body.length) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      fs.closeSync(f.fd);
      res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      return;
    }
    res.writeHead(206, { ...headers(type, active, pathname), 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
    return stream(start, end);
  }
  res.writeHead(200, { ...headers(type, active, pathname), 'accept-ranges': 'bytes', 'content-length': String(size) });
  stream(0, Math.max(0, size - 1));
}
