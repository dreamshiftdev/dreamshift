// Shared KeePass XML reader and field-reference resolver, used by file imports (pwimport.ts) and connected
// KeePassXC databases (keepassxc.ts).
import { decodeEntities } from '../kit/lib/mailtext.mjs';

export type XNode = { name: string; attrs: Record<string, string>; kids: XNode[]; text: string };

export type ParseXmlOptions = {
  /** Throw when tags are mismatched, unclosed, or malformed (used for keepassxc-cli output). */
  strict?: boolean;
  /** Replacement for invalid numeric character references (undefined keeps them as written). */
  invalidEntity?: string;
};

const MALFORMED = 'KeePassXC: the export is not well-formed XML.';

/** Linear-time XML reader: elements, attributes, text and CDATA; comments, declarations and DOCTYPE are skipped. */
export function parseXml(s: string, opts: ParseXmlOptions = {}): XNode {
  const { strict = false, invalidEntity } = opts;
  const decode = (raw: string) => (invalidEntity !== undefined ? decodeEntities(raw, { invalid: invalidEntity }) : decodeEntities(raw));
  const root: XNode = { name: '#root', attrs: {}, kids: [], text: '' };
  const stack: XNode[] = [root];
  // How many elements of each name are open: a stray close tag with none open skips walking the stack (linear time).
  const open = new Map<string, number>();
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    const top = stack[stack.length - 1];
    if (lt < 0) { top.text += decode(s.slice(i)); break; }
    if (lt > i) top.text += decode(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) {
      const e = s.indexOf('-->', lt + 4);
      if (e < 0 && strict) throw new Error(MALFORMED);
      i = e < 0 ? s.length : e + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const e = s.indexOf(']]>', lt + 9);
      if (e < 0 && strict) throw new Error(MALFORMED);
      top.text += s.slice(lt + 9, e < 0 ? s.length : e);
      i = e < 0 ? s.length : e + 3;
      continue;
    }
    if (s.startsWith('<?', lt)) {
      const e = s.indexOf('?>', lt + 2);
      if (e < 0 && strict) throw new Error(MALFORMED);
      i = e < 0 ? s.length : e + 2;
      continue;
    }
    if (s.startsWith('<!', lt)) {
      const e = s.indexOf('>', lt + 2);
      if (e < 0 && strict) throw new Error(MALFORMED);
      i = e < 0 ? s.length : e + 1;
      continue;
    }
    // Find the tag's end, skipping '>' inside quoted attribute values.
    let j = lt + 1;
    let q = '';
    while (j < s.length) {
      const c = s[j];
      if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
      j++;
    }
    if (strict && (j >= s.length || q)) throw new Error(MALFORMED);
    const tag = s.slice(lt + 1, j);
    i = j + 1;
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim();
      if (strict) {
        if (stack.length > 1 && top.name === name) {
          stack.pop();
          open.set(name, open.get(name)! - 1);
        } else throw new Error(MALFORMED);
      } else if (open.get(name)) {
        for (let n = stack.pop()!; ; n = stack.pop()!) {
          open.set(n.name, open.get(n.name)! - 1);
          if (n.name === name) break;
        }
      }
      continue;
    }
    const selfClosing = tag.endsWith('/');
    const body = selfClosing ? tag.slice(0, -1) : tag;
    const m = /^\s*([^\s/>]+)/.exec(body);
    if (!m) { if (strict) throw new Error(MALFORMED); continue; }
    const node: XNode = { name: m[1], attrs: {}, kids: [], text: '' };
    for (const a of body.slice(m[0].length).matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      node.attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
    }
    top.kids.push(node);
    if (!selfClosing) {
      stack.push(node);
      open.set(node.name, (open.get(node.name) ?? 0) + 1);
    }
  }
  if (strict && stack.length !== 1) throw new Error(MALFORMED);
  return root;
}

const kid = (n: XNode | undefined, name: string) => n?.kids.find((k) => k.name === name);
const kids = (n: XNode | undefined, name: string) => (n ? n.kids.filter((k) => k.name === name) : []);

/** A KeePass UUID (base64 of 16 bytes) as 32 lowercase hex digits. */
export const idOf = (b64: string): string | null => {
  const b = Buffer.from(b64.trim(), 'base64');
  return b.length === 16 ? b.toString('hex') : null;
};

/** The strings where KeePassXC and KeePass2Android keep an entry's additional websites. */
export const KEEPASS_MORE_URLS = /^(KP2A_URL(_\d+)?|URL_\d+)$/i;

/** KeePassXC keeps an entry's passkey in strings of this prefix. */
export const KEEPASS_PASSKEY = /^KPEX_PASSKEY_/;

export type KeepassEntry = {
  /** 32 lowercase hex digits when the UUID is 16 bytes, else ''. */
  id: string;
  /** Trimmed raw UUID text from XML (for import sourceId). */
  rawId?: string;
  /** Group path below the root group. */
  group: string[];
  /** String fields (last value per key, matching KeePass XML). */
  fields: Record<string, string>;
  /** Keys marked ProtectInMemory="True" (plus Password, which is always protected). */
  protectedFields?: Set<string>;
  /** True when the entry carries KeePassXC passkey strings. */
  hasPasskey?: boolean;
  /** True when the entry has binary attachments. */
  hasFiles?: boolean;
};

export type KeepassDoc = {
  entries: KeepassEntry[];
  recycled: number;
  hasRootGroup: boolean;
};

export type ResolvedKeepassEntry = KeepassEntry & {
  /** True when a credential field (UserName, Password, or TOTP) had an unresolved `{REF:...}` and was cleared. */
  unresolvedSecret: boolean;
};

const NIL_UUID = '0'.repeat(32);

function setField(obj: Record<string, string>, key: string, value: string) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

function countEntries(g: XNode): number {
  return kids(g, 'Entry').length + kids(g, 'Group').reduce((n, sub) => n + countEntries(sub), 0);
}

/** Read live entries from a KeePass 2.x XML document (recycle bin and History are never included). */
export function readKeepassXml(xml: string, opts: ParseXmlOptions = {}): KeepassDoc {
  const doc = kid(parseXml(xml, opts), 'KeePassFile');
  if (!doc) throw new Error(opts.strict ? 'KeePassXC: not a KeePass export.' : 'This XML file is not a KeePass export.');
  const meta = kid(doc, 'Meta');
  const recycleEnabled = kid(meta, 'RecycleBinEnabled')?.text.trim().toLowerCase() !== 'false';
  const rawRecycle = recycleEnabled ? kid(meta, 'RecycleBinUUID')?.text.trim() || null : null;
  const recycleId = rawRecycle && idOf(rawRecycle) !== NIL_UUID ? rawRecycle : null;
  const entries: KeepassEntry[] = [];
  let recycled = 0;

  const isRecycleGroup = (g: XNode): boolean => {
    if (!recycleEnabled) return false;
    const gid = kid(g, 'UUID')?.text.trim();
    const gname = kid(g, 'Name')?.text.trim() ?? '';
    return (!!recycleId && gid === recycleId) || gname === 'Recycle Bin';
  };

  const walk = (g: XNode, at: string[]) => {
    for (const e of kids(g, 'Entry')) {
      const rawId = kid(e, 'UUID')?.text.trim() || undefined;
      const id = rawId ? (idOf(rawId) ?? '') : '';
      const fields: Record<string, string> = {};
      const protectedFields = new Set<string>(['Password']);
      let hasPasskey = false;
      for (const s of kids(e, 'String')) {
        const k = kid(s, 'Key')?.text ?? '';
        if (!k) continue;
        const val = kid(s, 'Value');
        setField(fields, k, val?.text ?? '');
        if (val?.attrs.ProtectInMemory?.toLowerCase() === 'true') protectedFields.add(k);
        if (KEEPASS_PASSKEY.test(k)) hasPasskey = true;
      }
      entries.push({ id, rawId, group: at, fields, protectedFields, hasPasskey, hasFiles: kids(e, 'Binary').length > 0 });
    }
    for (const sub of kids(g, 'Group')) {
      if (isRecycleGroup(sub)) {
        recycled += countEntries(sub);
        continue;
      }
      walk(sub, [...at, kid(sub, 'Name')?.text.trim() ?? '']);
    }
  };

  const top = kid(kid(doc, 'Root'), 'Group');
  if (!top) return { entries: [], recycled: 0, hasRootGroup: false };
  if (isRecycleGroup(top)) return { entries: [], recycled: countEntries(top), hasRootGroup: true };
  walk(top, []);
  return { entries, recycled, hasRootGroup: true };
}

/** Primary URL first, then additional KeePassXC / KeePass2Android URLs. */
export function urlsOf(f: Record<string, string>): string[] {
  return [
    ...(Object.hasOwn(f, 'URL') ? [f.URL] : []),
    ...Object.entries(f).filter(([k]) => KEEPASS_MORE_URLS.test(k)).map(([, v]) => v),
  ];
}

/** The entry's TOTP as an otpauth URI or base32 secret: `otp`, `TimeOtp-Secret-Base32`, or `TOTP Seed` + `TOTP Settings`. */
export function totpOf(f: Record<string, string>): string | undefined {
  const otp = Object.hasOwn(f, 'otp') ? f.otp.trim() : '';
  if (otp) return otp;
  const timeOtp = Object.hasOwn(f, 'TimeOtp-Secret-Base32') ? f['TimeOtp-Secret-Base32'].trim() : '';
  if (timeOtp) return timeOtp;
  const seed = Object.hasOwn(f, 'TOTP Seed') ? f['TOTP Seed'].trim().replace(/\s/g, '') : '';
  if (!seed) return undefined;
  const settings = Object.hasOwn(f, 'TOTP Settings') ? f['TOTP Settings'] : '';
  const [period, digits] = settings.split(';');
  if (!digits || !/^\d+$/.test(digits) || !/^\d+$/.test(period ?? '')) return seed;
  return `otpauth://totp/KeePass?secret=${encodeURIComponent(seed)}&period=${period}&digits=${digits}`;
}

// ---------- Field references (`{REF:<WantedField>@<SearchIn>:<Text>}`) ----------

const KEEPASS_REF_RE = /\{REF:([TUPANI])@([TUPANIO]):([^{}]+)\}/gi;
const REF_FIELD: Record<string, string> = { T: 'Title', U: 'UserName', P: 'Password', A: 'URL', N: 'Notes' };
const STANDARD_FIELDS = new Set(Object.values(REF_FIELD));
const TOTP_FIELDS = new Set(['otp', 'TimeOtp-Secret-Base32', 'TOTP Seed']);
const MAX_REF_VALUE = 10_000;
const MAX_REF_DEPTH = 32;

const isClearField = (k: string) => k === 'Title' || k === 'URL' || KEEPASS_MORE_URLS.test(k);
const isTotpField = (k: string) => TOTP_FIELDS.has(k);
const isProtectedField = (e: KeepassEntry, k: string) => k === 'Password' || (e.protectedFields?.has(k) ?? false);
const normUuid = (s: string) => s.trim().replace(/-/g, '').toLowerCase();

/** True when a string contains a KeePass `{REF:...}` field reference. */
export const hasKeepassRef = (v: string | undefined): boolean => !!v && /\{REF:[TUPANI]@[TUPANIO]:[^{}]+\}/i.test(v);

/** Resolve `{REF:...}` references strictly within `entries` while keeping protected fields from leaking into clear or
 *  unprotected fields. Unresolved credential fields are cleared so reference syntax is never stored as a password. */
export function resolveKeepassEntries(entries: KeepassEntry[]): ResolvedKeepassEntry[] {
  const indexes = new Map<string, Map<string, KeepassEntry>>();
  const find = (by: string, needle: string, allowProtected: boolean): KeepassEntry | undefined => {
    if (by === 'P' && !allowProtected) return undefined;
    const ikey = `${by}:${allowProtected ? '1' : '0'}`;
    let index = indexes.get(ikey);
    if (!index) {
      index = new Map();
      for (const e of entries) {
        if (by === 'I') {
          if (e.id && !index.has(e.id.toLowerCase())) index.set(e.id.toLowerCase(), e);
        } else if (by === 'O') {
          for (const [k, v] of Object.entries(e.fields)) {
            if (STANDARD_FIELDS.has(k)) continue;
            if (!allowProtected && isProtectedField(e, k)) continue;
            if (v && !index.has(v)) index.set(v, e);
          }
        } else {
          const fk = REF_FIELD[by];
          if (!fk || !Object.hasOwn(e.fields, fk)) continue;
          if (!allowProtected && isProtectedField(e, fk)) continue;
          const v = e.fields[fk];
          if (v && !index.has(v)) index.set(v, e);
        }
      }
      indexes.set(ikey, index);
    }
    return index.get(by === 'I' ? normUuid(needle) : needle);
  };

  const entryIdx = new Map<KeepassEntry, number>(entries.map((e, i) => [e, i]));
  const cache = new Map<KeepassEntry, Map<string, string | null>>();
  const visiting = new Set<string>();

  const read = (e: KeepassEntry, field: string, allowProtected: boolean, depth: number): { value: string | null; depthHit: boolean } => {
    const raw = Object.hasOwn(e.fields, field) ? e.fields[field] : '';
    if (!hasKeepassRef(raw)) return { value: raw, depthHit: false };
    if (depth > MAX_REF_DEPTH) return { value: null, depthHit: true };
    const ckey = `${field}\0${allowProtected ? '1' : '0'}`;
    let mine = cache.get(e);
    if (mine?.has(ckey)) return { value: mine.get(ckey)!, depthHit: false };
    const vkey = `${entryIdx.get(e) ?? -1}\0${ckey}`;
    if (visiting.has(vkey)) return { value: null, depthHit: false };
    visiting.add(vkey);
    let out = '';
    let at = 0;
    let ok = true;
    let depthHit = false;
    for (const m of raw.matchAll(KEEPASS_REF_RE)) {
      const want = m[1].toUpperCase();
      const by = m[2].toUpperCase();
      const from = find(by, m[3], allowProtected);
      let piece: string | null = null;
      if (from) {
        if (want === 'I') piece = from.id ? from.id.toUpperCase() : null;
        else {
          const target = REF_FIELD[want];
          if (allowProtected || !isProtectedField(from, target)) {
            const sub = read(from, target, allowProtected, depth + 1);
            piece = sub.value;
            if (sub.depthHit) depthHit = true;
          }
        }
      }
      if (piece === null) { ok = false; break; }
      out += raw.slice(at, m.index) + piece;
      if (out.length > MAX_REF_VALUE) { ok = false; break; }
      at = m.index + m[0].length;
    }
    visiting.delete(vkey);
    const value = ok && out.length + (raw.length - at) <= MAX_REF_VALUE ? out + raw.slice(at) : null;
    if (!depthHit) {
      if (!mine) cache.set(e, (mine = new Map()));
      mine.set(ckey, value);
    }
    return { value, depthHit };
  };

  return entries.map((e) => {
    let unresolvedSecret = false;
    const fields: Record<string, string> = {};
    for (const [k, raw] of Object.entries(e.fields)) {
      if (!hasKeepassRef(raw)) {
        setField(fields, k, raw);
        continue;
      }
      const allowProtected = !isClearField(k) && (k === 'Password' || isTotpField(k) || isProtectedField(e, k));
      const { value } = read(e, k, allowProtected, 0);
      if (value !== null) {
        setField(fields, k, value);
      } else if (k === 'UserName' || k === 'Password' || isTotpField(k)) {
        unresolvedSecret = true;
      } else {
        setField(fields, k, raw);
      }
    }
    return { ...e, fields, unresolvedSecret };
  });
}
