// Documents in the preview (preview.ts): PDF, Word, Excel, PowerPoint and CSV files open as a page, the same in the
// desktop app, a browser and the phone apps, with no viewer of the platform needed (Android's web view has none for
// PDF, and none of them shows Office files).
//
// - PDF: a viewer page with pdf.js (pdfjs-dist), served from Taskdesk itself under the preview's own token
//   (`/preview/<token>/_taskdesk/pdfjs/…`, `LIBS`), so it loads through every client's own connection. The page runs in the
//   preview's sandbox (an opaque origin): the worker starts from a blob, and the file is fetched with `?raw=1`.
// - Word (.docx): docx-preview lays it out in the page as Word pages (served the same way as pdf.js).
// - Excel (.xlsx, .xlsm): read here (officezip.ts): every sheet as a table, tabs for the sheets, number and date
//   formats, bold, fills, merged cells and column widths.
// - PowerPoint (.pptx): read here: each slide as a scaled box with its text, pictures and tables where the slide
//   puts them (placeholders from the layout and master, theme colours).
// - CSV/TSV: a table.
// Older binary formats (.doc, .xls, .ppt) and OpenDocument files get a page that says so, with Download.
// No page here runs a script of the file: Office content becomes markup only, links only to http(s) and mail.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { child, find, findAll, kids, parseXml, rels, Zip, type XmlNode } from './officezip.ts';

export const LIB_SEGMENT = '_taskdesk/';

export const DOC_KINDS: Record<string, 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'tsv' | 'legacy'> = {
  '.pdf': 'pdf',
  '.docx': 'docx', '.docm': 'docx', '.dotx': 'docx',
  '.xlsx': 'xlsx', '.xlsm': 'xlsx', '.xltx': 'xlsx',
  '.pptx': 'pptx', '.pptm': 'pptx', '.ppsx': 'pptx', '.potx': 'pptx',
  '.csv': 'csv', '.tsv': 'tsv',
  '.doc': 'legacy', '.xls': 'legacy', '.ppt': 'legacy', '.rtf': 'legacy',
  '.odt': 'legacy', '.ods': 'legacy', '.odp': 'legacy', '.pages': 'legacy', '.numbers': 'legacy', '.key': 'legacy',
};

/** Office files bigger than this get the Download page instead of a preview. */
export const MAX_DOC = 60 * 1024 * 1024;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const BASE_CSS = `*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#1d1d1f;background:#fff}
.bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;overflow-x:auto;padding:6px 10px;background:#f6f6f8;border-bottom:1px solid #e3e3e8;font-size:12.5px;color:#555;min-height:36px}
.bar .name{font-weight:600;color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.bar a,.bar button{font:inherit;color:#1d1d1f;background:#fff;border:1px solid #d6d6dc;border-radius:6px;padding:2px 9px;text-decoration:none;cursor:pointer;white-space:nowrap}
.bar button:disabled{opacity:.45;cursor:default}
.note{margin:12px;padding:8px 12px;border-radius:8px;background:#fff6e0;color:#6b4e00;font-size:13px}
.empty{padding:48px 24px;text-align:center;color:#666}
@media (prefers-color-scheme:dark){body{background:#1c1c1e;color:#eee}.bar{background:#242426;border-color:#38383c;color:#aaa}.bar .name{color:#eee}.bar a,.bar button{background:#2c2c2e;color:#eee;border-color:#444}.note{background:#3a3220;color:#f3d48a}.empty{color:#999}}`;

function shell(title: string, body: string, shim: string, css = '', head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8">${shim}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${BASE_CSS}${css}</style>${head}</head><body>${body}</body></html>`;
}

function bar(name: string, extra = ''): string {
  return `<div class="bar"><span class="name" title="${esc(name)}">${esc(name)}</span>${extra}<a href="?raw=1" download="${esc(name)}" title="Download the file">Download</a></div>`;
}

/** The viewers' own browser libraries, served under the preview's token (`/preview/<token>/_taskdesk/<lib>/<file>`):
 *  only these packages and, in each, only the files a viewer page loads. */
const LIBS: Record<string, { pkg: string; files: RegExp }> = {
  pdfjs: { pkg: 'pdfjs-dist', files: /^(build\/pdf(\.worker)?\.min\.mjs|web\/pdf_viewer\.css|web\/images\/[\w.-]+\.(svg|png|gif)|wasm\/[\w.-]+\.(wasm|js)|standard_fonts\/[\w.-]+\.(pfb|ttf)|cmaps\/[\w.-]+\.bcmap)$/ },
  docx: { pkg: 'docx-preview', files: /^dist\/docx-preview\.min\.js$/ },
  jszip: { pkg: 'jszip', files: /^dist\/jszip\.min\.js$/ },
};
const libRoots = new Map<string, string | null>();
function libDir(pkg: string): string | null {
  if (!libRoots.has(pkg)) {
    const req = createRequire(import.meta.url);
    let dir: string | null = null;
    try {
      dir = path.dirname(req.resolve(`${pkg}/package.json`));
    } catch {
      // A package whose exports hide package.json: from its entry up to its own folder.
      try {
        for (let d = path.dirname(req.resolve(pkg)); d !== path.dirname(d); d = path.dirname(d)) {
          if (path.basename(d) === pkg.split('/').pop() && fs.existsSync(path.join(d, 'package.json'))) {
            dir = d;
            break;
          }
        }
      } catch {
        dir = null;
      }
    }
    libRoots.set(pkg, dir);
  }
  return libRoots.get(pkg) ?? null;
}

/** The file of a viewer library a page may load (`pdfjs/build/pdf.min.mjs`), or null for anything else. */
export function libFile(rel: string): string | null {
  const i = rel.indexOf('/');
  const lib = i > 0 ? LIBS[rel.slice(0, i)] : undefined;
  const inner = rel.slice(i + 1);
  if (!lib || !lib.files.test(inner)) return null;
  const dir = libDir(lib.pkg);
  if (!dir) return null;
  const file = path.join(dir, inner);
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// ---------- PDF ----------

const PDF_CSS = `body{background:#e9e9ee}.pages{padding:12px 0 40px;display:flex;flex-direction:column;align-items:center;gap:12px}
.page{position:relative;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);flex:none}.page canvas{position:absolute;inset:0;width:100%;height:100%}
.bar .num{font-variant-numeric:tabular-nums;white-space:nowrap}#err{display:none}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

/** The pdf.js viewer page for a PDF. `lib` is the absolute address of the viewer libraries (with the preview's token). */
export function pdfPage(name: string, lib: string, shim: string): string {
  const tools = `<span class="num" id="num">…</span><button id="out" title="Zoom out (−)">−</button><button id="fit" title="Fit to width (0)">Fit</button><button id="in" title="Zoom in (+)">+</button>`;
  const script = `<script type="module">
const LIB=${JSON.stringify(lib)};const base=new URL(LIB+"pdfjs/",location.href).href;
const $=(id)=>document.getElementById(id);
function fail(e){const n=$("err");n.style.display="block";n.textContent="This PDF could not be shown: "+(e&&e.message||e);$("num").textContent="";}
try{
const pdfjs=await import(base+"build/pdf.min.mjs");
const workerUrl=base+"build/pdf.worker.min.mjs";
// The sandbox's opaque origin can start a module worker only from a data: address (not from ours or a blob); it
// imports the real worker. Where even that fails, pdf.js runs on the page itself.
const port=await new Promise((done)=>{let w;try{w=new Worker("data:text/javascript,"+encodeURIComponent("import "+JSON.stringify(workerUrl)+";"),{type:"module"});}catch(e){return done(null);}
const t=setTimeout(()=>{w.terminate();done(null)},8000);w.addEventListener("message",()=>{clearTimeout(t);done(w)},{once:true});w.addEventListener("error",()=>{clearTimeout(t);w.terminate();done(null)},{once:true});});
if(port)pdfjs.GlobalWorkerOptions.workerPort=port;else{globalThis.pdfjsWorker=await import(workerUrl);pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;}
const raw=new URL(location.href);raw.search="?raw=1";raw.hash="";
const doc=await pdfjs.getDocument({url:raw.href,disableRange:true,useWorkerFetch:false,isEvalSupported:false,wasmUrl:base+"wasm/",standardFontDataUrl:base+"standard_fonts/",cMapUrl:base+"cmaps/",cMapPacked:true}).promise;
const wrap=$("pages");const views=[];let scale=0,fitMode=true;
for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i);const v=p.getViewport({scale:1});const d=document.createElement("div");d.className="page";d.dataset.n=i;wrap.appendChild(d);views.push({p,v,d,s:0});}
const fitScale=()=>Math.max(.2,Math.min(4,(wrap.clientWidth-24)/Math.max(...views.map(x=>x.v.width))));
async function draw(x){if(x.s===scale||x.busy)return;x.busy=true;const s=scale;const vp=x.p.getViewport({scale:s});const dpr=Math.min(window.devicePixelRatio||1,3);
const c=document.createElement("canvas");c.width=Math.floor(vp.width*dpr);c.height=Math.floor(vp.height*dpr);
await x.p.render({canvas:c,canvasContext:c.getContext("2d"),viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null}).promise;
const t=document.createElement("div");t.className="textLayer";
try{await new pdfjs.TextLayer({textContentSource:x.p.streamTextContent(),container:t,viewport:vp}).render();}catch(e){}
x.d.replaceChildren(c,t);x.s=s;x.busy=false;if(scale!==s)draw(x);}
const seen=new Set();
const io=new IntersectionObserver((es)=>{for(const e of es){const x=views[e.target.dataset.n-1];if(e.isIntersecting){seen.add(x);draw(x);}else seen.delete(x);}},{rootMargin:"600px 0px"});
function layout(){for(const x of views){x.d.style.width=Math.floor(x.v.width*scale)+"px";x.d.style.height=Math.floor(x.v.height*scale)+"px";x.d.style.setProperty("--scale-factor",scale);x.d.style.setProperty("--total-scale-factor",scale);}for(const x of seen)draw(x);}
function zoom(s,fit){fitMode=!!fit;const top=scrollY/document.body.scrollHeight;scale=Math.max(.2,Math.min(6,s));layout();scrollTo(0,top*document.body.scrollHeight);}
zoom(fitScale(),true);views.forEach(x=>io.observe(x.d));
$("in").onclick=()=>zoom(scale*1.2);$("out").onclick=()=>zoom(scale/1.2);$("fit").onclick=()=>zoom(fitScale(),true);
addEventListener("resize",()=>{if(fitMode)zoom(fitScale(),true)});
addEventListener("keydown",(e)=>{if(e.metaKey||e.ctrlKey||e.altKey)return;if(e.key==="+"||e.key==="=")zoom(scale*1.2);else if(e.key==="-")zoom(scale/1.2);else if(e.key==="0")zoom(fitScale(),true);});
const num=$("num");const tick=()=>{let cur=1;for(const x of views){if(x.d.offsetTop-60<=scrollY)cur=+x.d.dataset.n;}num.textContent=cur+" / "+doc.numPages;};
addEventListener("scroll",tick,{passive:true});tick();
}catch(e){fail(e)}
</script>`;
  return shell(
    name,
    `${bar(name, tools)}<div class="note" id="err"></div><div class="pages" id="pages"></div>${script}`,
    shim,
    PDF_CSS,
    `<link rel="stylesheet" href="${esc(lib)}pdfjs/web/pdf_viewer.css">`,
  );
}

// ---------- tables (Excel, CSV) ----------

const TABLE_CSS = `.tabs{display:flex;gap:2px;overflow-x:auto;padding:6px 8px 0;background:#f6f6f8;border-bottom:1px solid #e3e3e8;position:sticky;top:36px;z-index:4}
.tabs label{padding:4px 12px;border-radius:6px 6px 0 0;cursor:pointer;white-space:nowrap;font-size:12.5px;color:#555;border:1px solid transparent;border-bottom:none}
input.tab{position:absolute;opacity:0;pointer-events:none}.sheet{display:none}
.grid{overflow:auto;max-width:100%}table.cells{border-collapse:collapse;font-size:12.5px;table-layout:auto}
.cells td,.cells th{border:1px solid #e1e1e6;padding:2px 6px;white-space:pre;vertical-align:bottom;min-width:48px}
.cells thead th{position:sticky;top:0;background:#f2f2f5;color:#777;font-weight:500;z-index:2}
.cells tbody th{position:sticky;left:0;background:#f2f2f5;color:#777;font-weight:500;text-align:right;z-index:1}
.cells td.n{text-align:right;font-variant-numeric:tabular-nums}.cells td.c{text-align:center}.cells td.r{text-align:right}.cells td.l{text-align:left}
.cells td.w{white-space:pre-wrap}
@media (prefers-color-scheme:dark){.tabs{background:#242426;border-color:#38383c}.tabs label{color:#aaa}.cells td,.cells th{border-color:#3a3a3e}.cells thead th,.cells tbody th{background:#2a2a2d;color:#999}}`;

type Cell = { v: string; num?: boolean; style?: string; cls?: string; rs?: number; cs?: number; skip?: boolean };

const MAX_ROWS = 3000;
const MAX_COLS = 200;

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
function ref(r: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(r);
  return m ? { col: colIndex(m[1]!), row: Number(m[2]) - 1 } : null;
}

function tableHtml(rows: Map<number, Map<number, Cell>>, widths: Map<number, number>, nRows: number, nCols: number): string {
  const cols = Math.min(nCols, MAX_COLS);
  const shownRows = Math.min(nRows, MAX_ROWS);
  let h = '<div class="grid"><table class="cells"><colgroup><col>';
  for (let c = 0; c < cols; c++) h += widths.has(c) ? `<col style="width:${widths.get(c)}px;min-width:${widths.get(c)}px">` : '<col>';
  h += '</colgroup><thead><tr><th></th>';
  for (let c = 0; c < cols; c++) h += `<th>${colName(c)}</th>`;
  h += '</tr></thead><tbody>';
  for (let r = 0; r < shownRows; r++) {
    const row = rows.get(r);
    h += `<tr><th>${r + 1}</th>`;
    for (let c = 0; c < cols; c++) {
      const cell = row?.get(c);
      if (cell?.skip) continue;
      if (!cell) {
        h += '<td></td>';
        continue;
      }
      const cls = [cell.num ? 'n' : '', cell.cls ?? ''].filter(Boolean).join(' ');
      h += `<td${cls ? ` class="${cls}"` : ''}${cell.rs && cell.rs > 1 ? ` rowspan="${cell.rs}"` : ''}${cell.cs && cell.cs > 1 ? ` colspan="${Math.min(cell.cs, cols - c)}"` : ''}${cell.style ? ` style="${cell.style}"` : ''}>${esc(cell.v)}</td>`;
    }
    h += '</tr>';
  }
  h += '</tbody></table></div>';
  if (nRows > MAX_ROWS || nCols > MAX_COLS) h += `<div class="note">Showing the first ${Math.min(nRows, MAX_ROWS)} rows and ${cols} columns of ${nRows} × ${nCols}. Download the file for all of it.</div>`;
  return h;
}

function tabbed(name: string, sheets: { name: string; html: string }[], shim: string): string {
  if (sheets.length === 0) return shell(name, `${bar(name)}<div class="empty">This file has no sheets.</div>`, shim, TABLE_CSS);
  if (sheets.length === 1) return shell(name, bar(name) + sheets[0]!.html, shim, TABLE_CSS);
  let css = TABLE_CSS;
  let inputs = '';
  let labels = '';
  let panes = '';
  sheets.forEach((s, i) => {
    inputs += `<input class="tab" type="radio" name="t" id="t${i}"${i === 0 ? ' checked' : ''}>`;
    labels += `<label for="t${i}">${esc(s.name)}</label>`;
    panes += `<section class="sheet" id="s${i}">${s.html}</section>`;
    css += `#t${i}:checked~.tabs label[for=t${i}]{background:#fff;color:#1d1d1f;border-color:#e3e3e8;font-weight:600}#t${i}:checked~.panes #s${i}{display:block}`;
    css += `@media (prefers-color-scheme:dark){#t${i}:checked~.tabs label[for=t${i}]{background:#1c1c1e;color:#eee;border-color:#38383c}}`;
  });
  return shell(name, `${bar(name)}${inputs}<nav class="tabs">${labels}</nav><div class="panes">${panes}</div>`, shim, css);
}

/** CSV or TSV as a table (quotes and line breaks in quotes as in RFC 4180). */
export function parseDelimited(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"' && f === '') q = true;
    else if (ch === sep) {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      out.push(row);
      row = [];
      f = '';
      if (out.length > MAX_ROWS) break;
    } else f += ch;
  }
  if (f !== '' || row.length) {
    row.push(f);
    out.push(row);
  }
  return out;
}

export function delimitedPage(name: string, text: string, sep: string, shim: string): string {
  const data = parseDelimited(text.replace(/^﻿/, ''), sep);
  const rows = new Map<number, Map<number, Cell>>();
  let nCols = 0;
  data.forEach((r, i) => {
    nCols = Math.max(nCols, r.length);
    const m = new Map<number, Cell>();
    r.forEach((v, c) => {
      if (v !== '') m.set(c, { v, num: /^-?[\d.,]+%?$/.test(v.trim()) && /\d/.test(v) });
    });
    rows.set(i, m);
  });
  const total = text.split(/\r?\n/).length;
  return tabbed(name, [{ name, html: tableHtml(rows, new Map(), Math.max(data.length, data.length > MAX_ROWS ? total : 0), nCols) }], shim);
}

// ---------- Excel ----------

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_FMT: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@' };

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** A cell's number as Excel would show it with that format (the common cases: dates, times, decimals, thousands,
 *  percent, a currency sign; anything else falls back to the plain number). Pure. */
export function formatNumber(v: number, code: string | undefined, date1904 = false): string {
  const general = () => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(11))));
  if (!code || /^general$/i.test(code) || code === '@') return general();
  const sec = code.split(';');
  const pick = v < 0 && sec[1] ? sec[1] : v === 0 && sec[2] ? sec[2] : sec[0]!;
  const bare = pick.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
  if (/[dmyhs]/i.test(bare) && !/^[#0.,%\sE+-]*$/.test(bare)) {
    const ms = Math.round(((date1904 ? v + 1462 : v) - 25569) * 86400000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return general();
    const hasDate = /[dy]/i.test(bare) || (/m/i.test(bare) && !/[hs]/i.test(bare));
    const hasTime = /[hs]/i.test(bare);
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const secs = /s/i.test(bare);
    const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${secs ? `:${pad(d.getUTCSeconds())}` : ''}`;
    if (/^\[h\]/i.test(pick.trim())) {
      const total = Math.round(v * 86400);
      return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}${secs ? `:${pad(total % 60)}` : ''}`;
    }
    return hasDate && hasTime ? `${date} ${time}` : hasTime ? time : date;
  }
  const pct = bare.includes('%');
  const sci = /E[+-]/i.test(bare);
  const dec = /\.(0+)/.exec(bare)?.[1]?.length ?? (/\.(#+)/.test(bare) ? -1 : 0);
  const thousands = /[#0],[#0]/.test(bare);
  const n = Math.abs(v) * (pct ? 100 : 1);
  let s: string;
  if (sci) s = n.toExponential(Math.max(0, dec)).replace('e', 'E');
  else if (dec < 0) s = String(Number(n.toPrecision(11)));
  else {
    s = n.toFixed(dec);
    if (thousands) {
      const [i, f] = s.split('.');
      s = i!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
    }
  }
  const cur = /\[\$([^\]-]+)/.exec(pick)?.[1] ?? /["]?([€$£¥₹])["]?/.exec(pick.replace(/\[[^\]]*\]/g, ''))?.[1];
  if (cur) s = pick.indexOf(cur) < pick.search(/[#0]/) ? `${cur}${s}` : `${s} ${cur}`;
  if (pct) s += '%';
  const neg = v < 0 && !sec[1];
  const paren = v < 0 && sec[1] && /\(/.test(sec[1]);
  return paren ? `(${s})` : neg || (v < 0 && sec[1] && !paren && /-/.test(sec[1])) ? `-${s}` : s;
}

type XfStyle = { fmt?: string; css: string; date?: boolean; align?: string; wrap?: boolean };

function rgbOf(n: XmlNode | undefined, theme: string[] = []): string | undefined {
  if (!n) return undefined;
  const rgb = n.attrs.rgb;
  if (rgb && /^[0-9a-f]{8}$/i.test(rgb)) return rgb.slice(0, 2).toUpperCase() === '00' && rgb.slice(2) === '000000' ? undefined : `#${rgb.slice(2)}`;
  if (rgb && /^[0-9a-f]{6}$/i.test(rgb)) return `#${rgb}`;
  if (n.attrs.theme !== undefined) return theme[Number(n.attrs.theme)];
  return undefined;
}

function themeColors(zip: Zip, part: string | undefined): string[] {
  const xml = part ? zip.text(part) : undefined;
  if (!xml) return [];
  const scheme = find(parseXml(xml), 'clrScheme');
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return order.map((k) => {
    const n = child(scheme, k);
    const c = child(n, 'srgbClr')?.attrs.val ?? child(n, 'sysClr')?.attrs.lastClr;
    return c ? `#${c}` : '';
  });
}

export function xlsxPage(name: string, buf: Buffer, shim: string): string {
  const zip = new Zip(buf);
  const wbPart = 'xl/workbook.xml';
  const wb = parseXml(zip.text(wbPart) ?? '');
  const date1904 = ['1', 'true'].includes(find(wb, 'workbookPr')?.attrs.date1904 ?? '');
  const wbRels = rels(zip, wbPart);
  const themePart = [...wbRels.values()].find((r) => r.type.endsWith('/theme'))?.target;
  const theme = themeColors(zip, themePart);
  // Spreadsheet theme indexes: 0 lt1, 1 dk1, 2 lt2, 3 dk2, then the accents.
  const shared: string[] = [];
  const ssPart = [...wbRels.values()].find((r) => r.type.endsWith('/sharedStrings'))?.target ?? 'xl/sharedStrings.xml';
  const ss = zip.text(ssPart);
  if (ss) for (const si of findAll(parseXml(ss), 'si')) shared.push(textOf(si, new Set(['rPh', 'phoneticPr'])));
  const styles: XfStyle[] = [];
  const stPart = [...wbRels.values()].find((r) => r.type.endsWith('/styles'))?.target ?? 'xl/styles.xml';
  const st = zip.text(stPart);
  if (st) {
    const t = parseXml(st);
    const fmts = new Map<number, string>();
    for (const f of findAll(find(t, 'numFmts'), 'numFmt')) fmts.set(Number(f.attrs.numFmtId), f.attrs.formatCode ?? '');
    const fonts = kids(find(t, 'fonts'), 'font');
    const fills = kids(find(t, 'fills'), 'fill');
    for (const xf of kids(find(t, 'cellXfs'), 'xf')) {
      const id = Number(xf.attrs.numFmtId ?? 0);
      const css: string[] = [];
      const font = fonts[Number(xf.attrs.fontId ?? 0)];
      if (font && Number(xf.attrs.fontId ?? 0) !== 0) {
        if (child(font, 'b') && child(font, 'b')!.attrs.val !== '0') css.push('font-weight:600');
        if (child(font, 'i') && child(font, 'i')!.attrs.val !== '0') css.push('font-style:italic');
        if (child(font, 'u')) css.push('text-decoration:underline');
        const c = rgbOf(child(font, 'color'), theme);
        if (c && c !== '#000000') css.push(`color:${c}`);
      }
      const fill = child(fills[Number(xf.attrs.fillId ?? 0)], 'patternFill');
      if (fill && fill.attrs.patternType && fill.attrs.patternType !== 'none') {
        const c = rgbOf(child(fill, 'fgColor'), theme);
        if (c) {
          css.push(`background:${c}`);
          if (!css.some((x) => x.startsWith('color:'))) css.push('color:#1d1d1f');
        }
      }
      const al = child(xf, 'alignment');
      styles.push({
        fmt: fmts.get(id) ?? BUILTIN_FMT[id],
        date: DATE_IDS.has(id),
        css: css.join(';'),
        align: al?.attrs.horizontal,
        wrap: al?.attrs.wrapText === '1' || al?.attrs.wrapText === 'true',
      });
    }
  }
  const sheets: { name: string; html: string }[] = [];
  for (const s of findAll(find(wb, 'sheets'), 'sheet')) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = wbRels.get(s.attrs.id ?? '')?.target;
    const sheetName = s.attrs.name ?? 'Sheet';
    const raw = target ? zip.get(target) : undefined;
    if (!raw) {
      sheets.push({ name: sheetName, html: '<div class="empty">This sheet is a chart or is empty.</div>' });
      continue;
    }
    if (raw.length > 40 * 1024 * 1024) {
      sheets.push({ name: sheetName, html: '<div class="empty">This sheet is too big to preview. Download the file to open it.</div>' });
      continue;
    }
    sheets.push({ name: sheetName, html: sheetHtml(parseXml(raw.toString('utf8')), shared, styles, date1904) });
  }
  return tabbed(name, sheets, shim);
}

function textOf(n: XmlNode, skip: Set<string> = new Set()): string {
  let s = n.name === 't' ? n.text : '';
  for (const c of n.children) if (!skip.has(c.name)) s += textOf(c, skip);
  return s;
}

function sheetHtml(t: XmlNode, shared: string[], styles: XfStyle[], date1904: boolean): string {
  const rows = new Map<number, Map<number, Cell>>();
  let nRows = 0;
  let nCols = 0;
  const data = find(t, 'sheetData');
  let rowIdx = -1;
  for (const r of kids(data, 'row')) {
    rowIdx = r.attrs.r ? Number(r.attrs.r) - 1 : rowIdx + 1;
    if (rowIdx >= MAX_ROWS) {
      nRows = Math.max(nRows, rowIdx + 1);
      continue;
    }
    const m = new Map<number, Cell>();
    let colIdx = -1;
    for (const c of kids(r, 'c')) {
      const at = c.attrs.r ? ref(c.attrs.r) : null;
      colIdx = at ? at.col : colIdx + 1;
      const type = c.attrs.t ?? 'n';
      const v = child(c, 'v')?.text ?? '';
      const style = styles[Number(c.attrs.s ?? 0)];
      let text = '';
      let num = false;
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = textOf(child(c, 'is') ?? c);
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e' || type === 'str') text = v;
      else if (type === 'd') text = v.replace('T', ' ').replace(/(\.000)?Z?$/, '');
      else if (v !== '') {
        const n = Number(v);
        num = Number.isFinite(n);
        text = num ? formatNumber(n, style?.fmt ?? (style?.date ? 'yyyy-mm-dd' : undefined), date1904) : v;
      }
      if (!text && !style?.css) continue;
      const cls = style?.align === 'center' || style?.align === 'centerContinuous' ? 'c' : style?.align === 'right' ? 'r' : style?.align === 'left' ? 'l' : '';
      m.set(colIdx, { v: text, num: num && !cls, style: style?.css || undefined, cls: [cls, style?.wrap ? 'w' : ''].filter(Boolean).join(' ') || undefined });
      if (text) nCols = Math.max(nCols, colIdx + 1);
    }
    if (m.size) {
      rows.set(rowIdx, m);
      if ([...m.values()].some((x) => x.v)) nRows = Math.max(nRows, rowIdx + 1);
    }
  }
  for (const mc of findAll(find(t, 'mergeCells'), 'mergeCell')) {
    const [a, b] = (mc.attrs.ref ?? '').split(':');
    const s = a ? ref(a) : null;
    const e = b ? ref(b) : null;
    if (!s || !e || s.row >= MAX_ROWS) continue;
    let row = rows.get(s.row);
    if (!row) rows.set(s.row, (row = new Map()));
    const first = row.get(s.col) ?? { v: '' };
    first.rs = e.row - s.row + 1;
    first.cs = e.col - s.col + 1;
    row.set(s.col, first);
    for (let r = s.row; r <= Math.min(e.row, MAX_ROWS - 1); r++) {
      let rr = rows.get(r);
      if (!rr) rows.set(r, (rr = new Map()));
      for (let c = s.col; c <= e.col; c++) if (r !== s.row || c !== s.col) rr.set(c, { v: '', skip: true });
    }
    nRows = Math.max(nRows, Math.min(e.row + 1, MAX_ROWS));
    nCols = Math.max(nCols, e.col + 1);
  }
  const widths = new Map<number, number>();
  for (const col of findAll(find(t, 'cols'), 'col')) {
    const w = Number(col.attrs.width);
    if (!Number.isFinite(w) || col.attrs.customWidth === '0') continue;
    const hidden = col.attrs.hidden === '1' || col.attrs.hidden === 'true';
    for (let c = Number(col.attrs.min) - 1; c < Math.min(Number(col.attrs.max), MAX_COLS); c++) widths.set(c, hidden ? 0 : Math.round(w * 7 + 5));
  }
  if (!nRows || !nCols) return '<div class="empty">This sheet is empty.</div>';
  return tableHtml(rows, widths, nRows, nCols);
}

// ---------- Word ----------

const DOCX_CSS = `body{background:#e9e9ee}#doc{transform-origin:0 0}#doc .docx-wrapper{background:transparent;padding:12px 0 40px}
#doc .docx-wrapper>section.docx{margin-bottom:12px;box-shadow:0 1px 4px rgba(0,0,0,.18)}#err{display:none}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

/** Only links that leave nothing to run: http(s), mail, phone and anchors in the page. Pure. */
export function safeLinks(html: string): string {
  return html.replace(/\shref="([^"]*)"/gi, (m, href: string) => (/^(https?:|mailto:|tel:|#)/i.test(href.replace(/&amp;/g, '&').trim()) ? m : ''));
}

/** The Word viewer page: docx-preview lays the document out in the page as Word pages (its styles, fonts, colours,
 *  headers and footers), scaled to the pane. `lib` as for `pdfPage`. */
export function docxPage(name: string, lib: string, shim: string): string {
  const tools = `<button id="out" title="Zoom out (−)">−</button><button id="fit" title="Fit to width (0)">Fit</button><button id="in" title="Zoom in (+)">+</button>`;
  const script = `<script src="${esc(lib)}jszip/dist/jszip.min.js"></script><script src="${esc(lib)}docx/dist/docx-preview.min.js"></script><script>
(async function(){
const $=(id)=>document.getElementById(id);
try{
const raw=new URL(location.href);raw.search="?raw=1";raw.hash="";
const blob=await fetch(raw.href).then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.blob()});
const doc=$("doc");
await window.docx.renderAsync(blob,doc,undefined,{className:"docx",inWrapper:true,breakPages:true,useBase64URL:true,renderComments:false,experimental:false});
for(const a of doc.querySelectorAll("a[href]")){if(!/^(https?:|mailto:|tel:|#)/i.test(a.getAttribute("href").trim()))a.removeAttribute("href");else if(!/^#/.test(a.getAttribute("href")))a.target="_blank";}
for(const s of doc.querySelectorAll("script,iframe,object,embed"))s.remove();
// Word writes bullets as Symbol/Wingdings private-use characters; without those fonts they show as nothing.
const PUA={"\uf0b7":"\u2022","\uf0a7":"\u25aa","\uf076":"\u2756","\uf0d8":"\u27a2","\uf0fc":"\u2713","\uf06e":"\u25a0","\uf0a8":"\u25cb"};
for(const st of document.querySelectorAll("style"))if(/[\uf000-\uf0ff]/.test(st.textContent))st.textContent=st.textContent.replace(/[\uf000-\uf0ff]/g,(c)=>PUA[c]||"\u2022");
let scale=1,fit=true;const width=()=>Math.max(...[...doc.querySelectorAll("section.docx")].map(s=>s.offsetWidth),1);
function zoom(z,f){fit=!!f;scale=Math.max(.2,Math.min(4,z));doc.style.zoom=scale;}
const fitScale=()=>Math.min(1.5,(document.documentElement.clientWidth-16)/width());
zoom(fitScale(),true);
$("in").onclick=()=>zoom(scale*1.2);$("out").onclick=()=>zoom(scale/1.2);$("fit").onclick=()=>zoom(fitScale(),true);
addEventListener("resize",()=>{if(fit)zoom(fitScale(),true)});
addEventListener("keydown",(e)=>{if(e.metaKey||e.ctrlKey||e.altKey)return;if(e.key==="+"||e.key==="=")zoom(scale*1.2);else if(e.key==="-")zoom(scale/1.2);else if(e.key==="0")zoom(fitScale(),true);});
}catch(e){const n=$("err");n.style.display="block";n.textContent="This document could not be shown: "+(e&&e.message||e);}
})();
</script>`;
  return shell(name, `${bar(name, tools)}<div class="note" id="err"></div><div id="doc"></div>${script}`, shim, DOCX_CSS);
}

// ---------- PowerPoint ----------

const SLIDE_CSS = `body{background:#e9e9ee}.slides{padding:14px;display:flex;flex-direction:column;align-items:center;gap:14px}
.slide{position:relative;width:100%;max-width:1100px;background:#fff;color:#000;box-shadow:0 1px 4px rgba(0,0,0,.18);overflow:hidden;container-type:inline-size}
.slide .sh{position:absolute;display:flex;flex-direction:column;overflow:hidden}.slide .sh.ctr{justify-content:center}.slide .sh.b{justify-content:flex-end}
.slide p{margin:0;line-height:1.15;white-space:pre-wrap;overflow-wrap:break-word}.slide img{position:absolute;object-fit:fill}
.slide table{border-collapse:collapse;width:100%;height:100%}.slide td{border:1px solid #bbb;padding:.3cqw .6cqw;vertical-align:top}
.num{font-size:11px;color:#888;align-self:flex-start;max-width:1100px;width:100%;margin:-8px 0 0}
@media (prefers-color-scheme:dark){body{background:#111113}}`;

const IMG_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.webp': 'image/webp' };

type Rels = ReturnType<typeof rels>;
type Box = { x: number; y: number; w: number; h: number };
type Ph = { box?: Box; size?: number; anchor?: string; algn?: string; color?: string };

function xfrmOf(n: XmlNode | undefined): Box | undefined {
  const x = n && (n.name === 'xfrm' ? n : child(child(n, 'spPr') ?? child(n, 'grpSpPr') ?? n, 'xfrm'));
  const off = child(x, 'off');
  const ext = child(x, 'ext');
  if (!off || !ext) return undefined;
  return { x: Number(off.attrs.x), y: Number(off.attrs.y), w: Number(ext.attrs.cx), h: Number(ext.attrs.cy) };
}

export function pptxPage(name: string, buf: Buffer, shim: string): string {
  const zip = new Zip(buf);
  const presPart = 'ppt/presentation.xml';
  const pres = parseXml(zip.text(presPart) ?? '');
  const sz = find(pres, 'sldSz');
  const cx = Number(sz?.attrs.cx) || 12192000;
  const cy = Number(sz?.attrs.cy) || 6858000;
  const presRels = rels(zip, presPart);
  const slideParts = findAll(find(pres, 'sldIdLst'), 'sldId')
    .map((s) => presRels.get(s.attrs.id ?? '')?.target)
    .filter((p): p is string => !!p && zip.has(p));
  const cache = new Map<string, { tree: XmlNode; rels: Rels }>();
  const load = (part: string) => {
    let hit = cache.get(part);
    if (!hit) cache.set(part, (hit = { tree: parseXml(zip.text(part) ?? ''), rels: rels(zip, part) }));
    return hit;
  };
  let out = '';
  slideParts.forEach((part, i) => {
    try {
      out += slideHtml(zip, part, load, cx, cy);
    } catch (e) {
      out += `<div class="slide" style="aspect-ratio:${cx}/${cy}"><div class="empty">This slide could not be read (${esc((e as Error).message)}).</div></div>`;
    }
    out += `<div class="num">${i + 1} / ${slideParts.length}</div>`;
  });
  if (!slideParts.length) out = '<div class="empty">This presentation has no slides.</div>';
  return shell(name, `${bar(name)}<div class="slides">${out}</div>`, shim, SLIDE_CSS);
}

/** A theme font as a CSS stack, with metric-compatible free fonts after the Office ones. Pure. */
export function fontStack(face: string): string {
  const alt: Record<string, string> = { calibri: 'Carlito', 'calibri light': 'Carlito', cambria: 'Caladea', arial: 'Liberation Sans', 'times new roman': 'Liberation Serif', 'courier new': 'Liberation Mono' };
  const extra = alt[face.toLowerCase()];
  return [face, extra, '-apple-system', '"Segoe UI"', 'Helvetica', 'Arial', 'sans-serif'].filter(Boolean).map((f) => (/^[\w-]+$/.test(f!) || f!.startsWith('"') ? f : `"${f!.replace(/["\\<>;]/g, '')}"`)).join(',');
}

/** A colour with its DrawingML modifiers (lumMod, lumOff, tint, shade, alpha is ignored). Pure. */
export function withMods(hex: string, n: XmlNode): string {
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  if (![r, g, b].every(Number.isFinite)) return hex;
  const v = (name: string) => {
    const m = child(n, name)?.attrs.val;
    return m === undefined ? undefined : Number(m) / 100000;
  };
  const tint = v('tint');
  const shade = v('shade');
  if (tint !== undefined) [r, g, b] = [r, g, b].map((c) => c * tint + (1 - tint)) as [number, number, number];
  if (shade !== undefined) [r, g, b] = [r, g, b].map((c) => c * shade) as [number, number, number];
  const mod = v('lumMod');
  const off = v('lumOff');
  if (mod !== undefined || off !== undefined) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let l = (max + min) / 2;
    const d = max - min;
    const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    if (h < 0) h += 6;
    l = Math.min(1, Math.max(0, l * (mod ?? 1) + (off ?? 0)));
    const c = (1 - Math.abs(2 * l - 1)) * sat;
    const x = c * (1 - Math.abs((h % 2) - 1));
    const m = l - c / 2;
    const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
    [r, g, b] = [r1 + m, g1 + m, b1 + m];
  }
  return `#${[r, g, b].map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function slideHtml(zip: Zip, part: string, load: (p: string) => { tree: XmlNode; rels: Rels }, cx: number, cy: number): string {
  const slide = load(part);
  const layoutPart = [...slide.rels.values()].find((r) => r.type.endsWith('/slideLayout'))?.target;
  const layout = layoutPart ? load(layoutPart) : undefined;
  const masterPart = layout ? [...layout.rels.values()].find((r) => r.type.endsWith('/slideMaster'))?.target : undefined;
  const master = masterPart ? load(masterPart) : undefined;
  const themePart = master ? [...master.rels.values()].find((r) => r.type.endsWith('/theme'))?.target : undefined;
  const t = themeColors(zip, themePart);
  const scheme: Record<string, string> = { lt1: t[0]!, dk1: t[1]!, lt2: t[2]!, dk2: t[3]!, accent1: t[4]!, accent2: t[5]!, accent3: t[6]!, accent4: t[7]!, accent5: t[8]!, accent6: t[9]!, hlink: t[10]!, folHlink: t[11]! };
  scheme.tx1 = scheme.dk1!;
  scheme.bg1 = scheme.lt1!;
  scheme.tx2 = scheme.dk2!;
  scheme.bg2 = scheme.lt2!;
  const color = (n: XmlNode | undefined): string | undefined => {
    const f = n && (n.name === 'solidFill' ? n : child(n, 'solidFill'));
    if (!f) return undefined;
    const s = child(f, 'srgbClr');
    if (s?.attrs.val) return withMods(`#${s.attrs.val}`, s);
    const sc = child(f, 'schemeClr');
    if (sc?.attrs.val && scheme[sc.attrs.val]) return withMods(scheme[sc.attrs.val]!, sc);
    return undefined;
  };
  // The theme's fonts: headings (major) and body (minor).
  const themeTree = themePart ? parseXml(zip.text(themePart) ?? '') : undefined;
  const major = child(find(themeTree, 'majorFont'), 'latin')?.attrs.typeface;
  const minor = child(find(themeTree, 'minorFont'), 'latin')?.attrs.typeface;
  const family = (f: string | undefined) => (f ? `font-family:${fontStack(f)}` : '');
  // Placeholders of the layout and master: their place and default text size, by idx and by type.
  const masterStyles = find(master?.tree, 'txStyles');
  const defSize = (kind: string, lvl: number): number | undefined => {
    const st = child(masterStyles, kind === 'title' ? 'titleStyle' : kind === 'other' ? 'otherStyle' : 'bodyStyle');
    const v = child(child(st, `lvl${lvl + 1}pPr`), 'defRPr')?.attrs.sz;
    return v ? Number(v) : undefined;
  };
  const defColor = (kind: string): string | undefined =>
    color(child(child(child(masterStyles, kind === 'title' ? 'titleStyle' : 'bodyStyle'), 'lvl1pPr'), 'defRPr'));
  const defAlgn = (kind: string, lvl: number): string | undefined =>
    child(child(masterStyles, kind === 'title' ? 'titleStyle' : kind === 'other' ? 'otherStyle' : 'bodyStyle'), `lvl${lvl + 1}pPr`)?.attrs.algn;
  const phs = (tree: XmlNode | undefined) => {
    const byIdx = new Map<string, Ph>();
    const byType = new Map<string, Ph>();
    for (const sp of findAll(find(tree, 'spTree'), 'sp')) {
      const ph = find(child(sp, 'nvSpPr'), 'ph');
      if (!ph) continue;
      const info: Ph = { box: xfrmOf(sp), anchor: find(child(sp, 'txBody'), 'bodyPr')?.attrs.anchor };
      const s = find(find(child(sp, 'txBody'), 'lstStyle'), 'defRPr')?.attrs.sz;
      if (s) info.size = Number(s);
      const al = find(find(child(sp, 'txBody'), 'lstStyle'), 'lvl1pPr')?.attrs.algn;
      if (al) info.algn = al;
      const c = color(find(find(child(sp, 'txBody'), 'lstStyle'), 'defRPr'));
      if (c) info.color = c;
      if (ph.attrs.idx) byIdx.set(ph.attrs.idx, info);
      byType.set(ph.attrs.type ?? 'body', info);
    }
    return { byIdx, byType };
  };
  const lay = phs(layout?.tree);
  const mas = phs(master?.tree);
  const lookup = (ph: XmlNode): Ph => {
    const type = ph.attrs.type ?? 'body';
    const alt = type === 'ctrTitle' ? 'title' : type === 'subTitle' ? 'body' : type;
    const pick = (k: 'box' | 'size' | 'anchor' | 'algn' | 'color') =>
      (ph.attrs.idx ? lay.byIdx.get(ph.attrs.idx)?.[k] : undefined) ?? lay.byType.get(type)?.[k] ?? lay.byType.get(alt)?.[k] ?? mas.byType.get(type)?.[k] ?? mas.byType.get(alt)?.[k];
    return { box: pick('box') as Box | undefined, size: pick('size') as number | undefined, anchor: pick('anchor') as string | undefined, algn: pick('algn') as string | undefined, color: pick('color') as string | undefined };
  };
  const fs = (hundredths: number) => `${((hundredths / 100) * 12700 * 100) / cx}cqw`;
  const pct = (b: Box) => `left:${(b.x / cx) * 100}%;top:${(b.y / cy) * 100}%;width:${(b.w / cx) * 100}%;height:${(b.h / cy) * 100}%`;

  const paras = (body: XmlNode | undefined, kind: string, phSize: number | undefined, bullets: boolean, phAlgn?: string): string => {
    if (!body) return '';
    let h = '';
    const listSize = find(child(body, 'lstStyle'), 'defRPr')?.attrs.sz;
    for (const p of kids(body, 'p')) {
      const pPr = child(p, 'pPr');
      const lvl = Number(pPr?.attrs.lvl ?? 0);
      const algn = pPr?.attrs.algn ?? find(child(body, 'lstStyle'), `lvl${lvl + 1}pPr`)?.attrs.algn ?? phAlgn ?? (kind === 'other' ? undefined : defAlgn(kind, lvl));
      const base = Number(listSize ?? phSize ?? defSize(kind, lvl) ?? 1800);
      let inner = '';
      let first: number | undefined;
      for (const r of p.children) {
        if (r.name === 'br') {
          inner += '\n';
          continue;
        }
        if (r.name !== 'r' && r.name !== 'fld') continue;
        const rPr = child(r, 'rPr');
        const size = rPr?.attrs.sz ? Number(rPr.attrs.sz) : base;
        first ??= size;
        const css: string[] = [];
        if (size !== base) css.push(`font-size:${fs(size)}`);
        if (rPr?.attrs.b === '1') css.push('font-weight:700');
        if (rPr?.attrs.i === '1') css.push('font-style:italic');
        if (rPr?.attrs.u && rPr.attrs.u !== 'none') css.push('text-decoration:underline');
        const c = color(rPr);
        if (c) css.push(`color:${c}`);
        const text = esc(child(r, 't')?.text ?? '');
        inner += css.length ? `<span style="${css.join(';')}">${text}</span>` : text;
      }
      const hasBullet = bullets && inner.trim() && !child(pPr, 'buNone') && kind !== 'title';
      const bu = child(pPr, 'buChar')?.attrs.char;
      const end = child(p, 'endParaRPr')?.attrs.sz;
      const style = [`font-size:${fs(first ?? (end ? Number(end) : base))}`, algn === 'ctr' ? 'text-align:center' : algn === 'r' ? 'text-align:right' : algn === 'just' ? 'text-align:justify' : '', lvl || hasBullet ? `padding-left:${lvl * 3 + (hasBullet ? 2 : 0)}cqw;text-indent:${hasBullet ? -1.6 : 0}cqw` : ''].filter(Boolean).join(';');
      h += `<p style="${style}">${hasBullet ? `${esc(bu ?? '•')} ` : ''}${inner || '&#8203;'}</p>`;
    }
    return h;
  };

  const walk = (tree: XmlNode | undefined, partRels: Rels, map: (b: Box) => Box, isSlide: boolean): string => {
    let h = '';
    for (const n of tree?.children ?? []) {
      if (n.name === 'sp') {
        const ph = find(child(n, 'nvSpPr'), 'ph');
        // A layout's or master's placeholders are empty frames on the slide itself; only their other shapes show.
        if (!isSlide && ph) continue;
        const info = ph ? lookup(ph) : {};
        const box = xfrmOf(n) ?? info.box;
        const body = child(n, 'txBody');
        const fill = color(child(n, 'spPr'));
        if (!box || (!body && !fill)) continue;
        const kind = ph ? (/title/i.test(ph.attrs.type ?? '') ? 'title' : 'body') : 'other';
        const anchor = find(body, 'bodyPr')?.attrs.anchor ?? info.anchor ?? (kind === 'title' ? 'ctr' : 't');
        const text = paras(body, kind, info.size, !!ph && kind === 'body' && ph.attrs.type !== 'subTitle' && ph.attrs.type !== 'ctrTitle', info.algn);
        // A shape's own text colour from its style (e.g. white on a filled shape).
        const fontRef = child(child(n, 'style'), 'fontRef');
        const fontColor = (fontRef ? color({ name: 'solidFill', attrs: {}, text: '', children: fontRef.children }) : undefined) ?? info.color ?? (ph ? defColor(kind) : undefined);
        if (!text.replace(/<[^>]+>|&#8203;/g, '').trim() && !fill) continue;
        h += `<div class="sh${anchor === 'ctr' ? ' ctr' : anchor === 'b' ? ' b' : ''}" style="${pct(map(box))}${fill ? `;background:${fill}` : ''}${fontColor ? `;color:${fontColor}` : ''};${family(kind === 'title' ? major : minor)};padding:${(91440 / cx) * 100}cqw ${(91440 / cx) * 100 * 1.4}cqw">${text}</div>`;
      } else if (n.name === 'pic') {
        const box = xfrmOf(n);
        const id = find(child(n, 'blipFill'), 'blip')?.attrs.embed;
        const target = id ? partRels.get(id) : undefined;
        if (!box || !target || target.external) continue;
        const type = IMG_TYPES[path.extname(target.target).toLowerCase()];
        const data = type ? zip.get(target.target) : undefined;
        if (!data || data.length > 15 * 1024 * 1024) continue;
        h += `<img alt="" src="data:${type};base64,${data.toString('base64')}" style="${pct(map(box))}">`;
      } else if (n.name === 'graphicFrame') {
        const box = xfrmOf(child(n, 'xfrm'));
        const tbl = find(n, 'tbl');
        if (!box || !tbl) continue;
        let t = '<table>';
        for (const tr of kids(tbl, 'tr')) {
          t += '<tr>';
          for (const tc of kids(tr, 'tc')) {
            if (tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1') continue;
            const span = `${tc.attrs.gridSpan ? ` colspan="${tc.attrs.gridSpan}"` : ''}${tc.attrs.rowSpan ? ` rowspan="${tc.attrs.rowSpan}"` : ''}`;
            const bg = color(child(tc, 'tcPr'));
            t += `<td${span}${bg ? ` style="background:${bg}"` : ''}>${paras(child(tc, 'txBody'), 'other', 1400, false)}</td>`;
          }
          t += '</tr>';
        }
        h += `<div class="sh" style="${pct(map(box))}">${t}</table></div>`;
      } else if (n.name === 'grpSp') {
        const x = child(child(n, 'grpSpPr'), 'xfrm');
        const off = child(x, 'off');
        const ext = child(x, 'ext');
        const choff = child(x, 'chOff');
        const chext = child(x, 'chExt');
        const sx = ext && chext && Number(chext.attrs.cx) ? Number(ext.attrs.cx) / Number(chext.attrs.cx) : 1;
        const sy = ext && chext && Number(chext.attrs.cy) ? Number(ext.attrs.cy) / Number(chext.attrs.cy) : 1;
        const inner = (b: Box): Box =>
          map({ x: Number(off?.attrs.x ?? 0) + (b.x - Number(choff?.attrs.x ?? 0)) * sx, y: Number(off?.attrs.y ?? 0) + (b.y - Number(choff?.attrs.y ?? 0)) * sy, w: b.w * sx, h: b.h * sy });
        h += walk(n, partRels, inner, isSlide);
      }
    }
    return h;
  };
  const bgOf = (tree: XmlNode | undefined) => color(find(find(tree, 'bg'), 'bgPr'));
  const bg = bgOf(slide.tree) ?? bgOf(layout?.tree) ?? bgOf(master?.tree);
  const id = (b: Box) => b;
  // The master's and the layout's own shapes (logos, bars) under the slide's, unless the slide hides them.
  const showMaster = find(slide.tree, 'sld')?.attrs.showMasterSp !== '0';
  let body = '';
  if (showMaster && master) body += walk(find(master.tree, 'spTree'), master.rels, id, false);
  if (showMaster && layout) body += walk(find(layout.tree, 'spTree'), layout.rels, id, false);
  body += walk(find(slide.tree, 'spTree'), slide.rels, id, true);
  return `<div class="slide" style="aspect-ratio:${cx}/${cy}${bg ? `;background:${bg}` : ''};${family(minor)}">${body}</div>`;
}

// ---------- the rest ----------

export function legacyPage(name: string, shim: string): string {
  const ext = path.extname(name).toLowerCase();
  const modern: Record<string, string> = { '.doc': '.docx', '.xls': '.xlsx', '.ppt': '.pptx' };
  const hint = modern[ext] ? ` Saved as ${modern[ext]}, it shows here.` : '';
  return shell(name, `${bar(name)}<div class="empty">${esc(name)} can't be previewed here.${hint}</div>`, shim);
}

export function failedPage(name: string, why: string, shim: string): string {
  return shell(name, `${bar(name)}<div class="empty">${esc(name)} could not be read: ${esc(why)}</div>`, shim);
}

/** The page for an Office or CSV file's bytes (PDF has its own, `pdfPage`). Never throws: a broken file gets a page that says so. */
export async function documentPage(kind: string, name: string, buf: Buffer, shim: string): Promise<string> {
  try {
    if (kind === 'xlsx') return xlsxPage(name, buf, shim);
    if (kind === 'pptx') return pptxPage(name, buf, shim);
    if (kind === 'csv' || kind === 'tsv') return delimitedPage(name, buf.toString('utf8'), kind === 'tsv' ? '\t' : guessSep(buf.toString('utf8', 0, 4096)), shim);
    return legacyPage(name, shim);
  } catch (e) {
    return failedPage(name, (e as Error).message || String(e), shim);
  }
}

/** A CSV's separator: comma, or semicolon (Excel in many countries), or tab, whichever the first lines use most. */
export function guessSep(head: string): string {
  const line = head.split(/\r?\n/).slice(0, 5).join('\n').replace(/"[^"]*"/g, '');
  const count = (c: string) => line.split(c).length - 1;
  const best = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0]!;
  return count(best) ? best : ',';
}
