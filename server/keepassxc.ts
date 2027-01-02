// KeePass databases (.kdbx) for website logins, through `keepassxc-cli` (apt install keepassxc; pwmanagers.ts has the
// overview, docs/logins.md "Other password managers").
//
// The token (`kpx_…`, pwmanagers.ts) holds { file, password, keyFile? }: the absolute path of a database the service
// can read on this server (kept in sync by the person's own tool: Syncthing, Nextcloud, a git pull, …) and its
// password. Each read decrypts the file once with `keepassxc-cli export -f xml` (the password on stdin, never argv)
// and parses the XML in memory. Entries in the recycle bin and old versions (History) are never used.
//
// A "vault" (the scope) is a group path below the root ("Agents", "Work/Agents"; its subgroups count too), "*" = the
// whole database. Item ids are the entries' UUIDs as 32 hex digits. KeePass has no credit-card type: no cards.
//
// Pure parts (tested): the small XML reader, entries and their TOTP from KeePassXC's `otp` field or the older
// `TOTP Seed` + `TOTP Settings` fields.
import fs from 'node:fs';
import path from 'node:path';
import type { ItemMeta, ItemSecrets } from './onepass.ts';
import { hostOf } from './onepass.ts';
import { type Manager, decodeToken, findBin, firstErrorLine, runCli } from './pwmanagers.ts';
import { type KeepassEntry, type XNode, parseXml as parseKeepassXml, readKeepassXml, resolveKeepassEntries, totpOf, urlsOf } from './keepass.ts';

/** keepassxc-cli output: strict XML, and a reference to no character is dropped, not kept as text. */
const KPX_XML = { strict: true, invalidEntity: '' } as const;

export type KpxCred = { file: string; password: string; keyFile?: string };

/** The credential of a `kpx_` token, checked (absolute paths only). */
export function credOf(token: string): KpxCred {
  const c = decodeToken(token.trim(), 'keepassxc');
  if (!c) throw new Error('KeePassXC: not a KeePassXC token.');
  const abs = (p: string | undefined) => !!p && path.isAbsolute(p) && !p.includes('\0') && path.normalize(p) === p;
  if (!abs(c.file)) throw new Error('KeePassXC: the database needs an absolute path on the server.');
  if (c.keyFile && !abs(c.keyFile)) throw new Error('KeePassXC: the key file needs an absolute path on the server.');
  if (!c.password && !c.keyFile) throw new Error('KeePassXC: a password or a key file is needed.');
  return { file: c.file, password: c.password ?? '', ...(c.keyFile ? { keyFile: c.keyFile } : {}) };
}

export const parseXml = (xml: string): XNode => parseKeepassXml(xml, KPX_XML);

export type KpxEntry = KeepassEntry;

/** Every live entry of the database (not in the recycle bin, not an old version), with its group path below the root. */
export function entriesOf(xml: string): KpxEntry[] {
  return readKeepassXml(xml, KPX_XML).entries.filter((e) => !!e.id);
}

/** The entry is in the scope: "*" (everything), or the group path ("Work/Agents") or one below it. */
export function inScope(e: KpxEntry, scope: string): boolean {
  const s = scope.trim().replace(/^\/+|\/+$/g, '');
  if (!s || s === '*') return true;
  const want = s.split('/').map((x) => x.trim().toLowerCase());
  return want.length <= e.group.length && want.every((w, i) => e.group[i].trim().toLowerCase() === w);
}

const hostsOf = (e: KpxEntry) => [...new Set(urlsOf(e.fields).map((v) => hostOf(v)).filter((h): h is string => !!h))];
const titleOf = (e: KpxEntry) => (e.fields.Title ?? '').slice(0, 120) || e.id;

/** Entries inside `scope` with `{REF:...}` resolved strictly within that scope. */
const scoped = (entries: KpxEntry[], scope: string) => resolveKeepassEntries(entries.filter((e) => inScope(e, scope)));

/** The scope's login entries (with a website), no secrets. */
export function listOf(entries: KpxEntry[], scope: string): ItemMeta[] {
  return scoped(entries, scope)
    .map((e) => ({ e, hosts: hostsOf(e) }))
    .filter((x) => x.hosts.length)
    .map(({ e, hosts }) => ({
      id: e.id,
      title: titleOf(e),
      hosts,
      ...(!e.protectedFields?.has('UserName') && e.fields.UserName && e.fields.UserName.length < 200 ? { user: e.fields.UserName } : {}),
    }));
}

/** One entry of the scope with its secrets. */
export function itemOf(entries: KpxEntry[], scope: string, id: string): { meta: ItemMeta | null; secrets: ItemSecrets } {
  const e = scoped(entries, scope).find((x) => x.id === id.toLowerCase());
  if (!e) return { meta: null, secrets: {} };
  if (e.unresolvedSecret) throw new Error('KeePassXC: this entry takes its username or password from another entry that is missing or outside the chosen group.');
  const otp = totpOf(e.fields);
  const f = e.fields;
  return { meta: { id: e.id, title: titleOf(e), hosts: hostsOf(e) }, secrets: { ...(f.UserName ? { username: f.UserName } : {}), ...(f.Password ? { password: f.Password } : {}), ...(otp ? { otp } : {}) } };
}

// ---------- running keepassxc-cli ----------

export const kpxBin = () => findBin('TASKDESK_KEEPASSXC_BIN', ['/usr/bin/keepassxc-cli', '/usr/local/bin/keepassxc-cli', '/opt/homebrew/bin/keepassxc-cli', '/Applications/KeePassXC.app/Contents/MacOS/keepassxc-cli']);

/** The database's entries (decrypted once, in memory). */
export async function readDb(token: string): Promise<KpxEntry[]> {
  const c = credOf(token);
  const bin = kpxBin();
  if (!bin) throw new Error('KeePassXC: keepassxc-cli is not installed on this server (apt install keepassxc).');
  if (!fs.existsSync(c.file)) throw new Error(`KeePassXC: the service cannot read ${c.file} on this server.`);
  const args = ['export', '-q', '-f', 'xml', ...(c.keyFile ? ['-k', c.keyFile] : []), ...(c.password ? [] : ['--no-password']), c.file];
  let r;
  try {
    r = await runCli(bin, args, { PATH: '/usr/bin:/bin', HOME: '/nonexistent', QT_QPA_PLATFORM: 'offscreen' }, c.password ? `${c.password}\n` : '');
  } catch (e) {
    throw new Error(`KeePassXC: ${(e as Error).message}`);
  }
  if (r.code !== 0 || !r.out.includes('<KeePassFile')) throw new Error(`KeePassXC: ${firstErrorLine(r.err, 'the database did not open (wrong password or key file?)')}`);
  return entriesOf(r.out);
}

const checkScope = (entries: KpxEntry[], scope: string) => {
  const s = scope.trim();
  if (s && s !== '*' && !entries.some((e) => inScope(e, s))) throw new Error(`KeePassXC: no entries in a group "${s}".`);
};

export const keepassxc: Manager = {
  id: 'keepassxc',
  label: 'KeePassXC',
  listItems: async (token, scope) => {
    const all = await readDb(token);
    checkScope(all, scope);
    return listOf(all, scope);
  },
  getItem: async (token, scope, id) => {
    if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('Bad item id.');
    return itemOf(await readDb(token), scope, id);
  },
  listCards: async () => [],
  getCard: async () => ({ meta: null, secrets: null }),
};
