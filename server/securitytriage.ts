// What Server Security does with what the hourly scan found (docs/server-security.md), decided by rules alone, without
// a model: an emergency, something to tell the admin, or nothing for now with the reason Settings shows.
// Pure: no files, no clock.
import type { Finding, Scan, Updates } from './securityguard.ts';

const DAY = 86_400_000;
/** A fix that should be in by itself but is not after this long is no longer quiet. */
export const OVERDUE = 7 * DAY;
/** How long "This is fine" holds. */
export const ACCEPT_DAYS = 90;
export const ACCEPT_KEV_DAYS = 30;

/** What the admin accepted, and how bad it was then. `key` is findingKey or portKey. */
export type Accepted = { key: string; at: number; until: number; by?: string; label?: string; severity?: string; exposed?: boolean; kev?: string[]; /** Whose containers ran the image then. */ owners?: string[] };

export type Quiet =
  | { why: 'accepted'; until: number }
  /** The update is there and goes in by itself, from `at` on. */
  | { why: 'update'; at?: number }
  | { why: 'reboot' }
  /** No newer version to install yet: from its package source, or with the next Dreamshift update. */
  | { why: 'no-version'; from: 'system' | 'dreamshift' };
export type Verdict = { kind: 'emergency' } | { kind: 'ask' } | { kind: 'quiet'; quiet: Quiet };

export type TriageContext = {
  now: number;
  updates: Updates | null;
  accepted: Accepted[];
  /** When each finding (findingKey) was first seen; a missing one is new now. */
  since: Record<string, number>;
  /** When an update that may fix it was first on offer, per findingKey: a newer version of the same package does not
   *  start the week again. */
  fixSince?: Record<string, number>;
  /** The package lists are out of date: "no newer version" is not known then (Scan.host.aptStale). */
  aptStale?: boolean;
};

const imageName = (image: string) => image.replace(/@.*$/, '').replace(/:[^/:]+$/, '');

// Trivy names a system's own packages "<host or image> (ubuntu 24.04)".
const SYSTEM_TARGET = / \([a-z]+ [\d.]+\)$/i;

/** Debian's version order (deb-version(7)): below 0 when `a` is older. Pure. */
export function compareDeb(a: string, b: string): number {
  const split = (v: string) => {
    const [, epoch = '0', rest = ''] = /^(?:(\d+):)?(.*)$/.exec(v.trim()) ?? [];
    const dash = rest.lastIndexOf('-');
    return [epoch, dash < 0 ? rest : rest.slice(0, dash), dash < 0 ? '0' : rest.slice(dash + 1)];
  };
  // "~" sorts before the end, letters before everything else.
  const order = (c: string | undefined) => (c === undefined || /\d/.test(c) ? 0 : c === '~' ? -1 : /[a-z]/i.test(c) ? c.charCodeAt(0) : c.charCodeAt(0) + 256);
  const part = (x: string, y: string): number => {
    while (x || y) {
      const [tx, ty] = [/^\D*/.exec(x)![0], /^\D*/.exec(y)![0]];
      for (let i = 0; i < Math.max(tx.length, ty.length); i++) {
        const d = order(tx[i]) - order(ty[i]);
        if (d) return d;
      }
      const [nx, ny] = [/^\d*/.exec(x.slice(tx.length))![0], /^\d*/.exec(y.slice(ty.length))![0]];
      const d = BigInt(nx || 0) - BigInt(ny || 0);
      if (d) return d > 0n ? 1 : -1;
      [x, y] = [x.slice(tx.length + nx.length), y.slice(ty.length + ny.length)];
    }
    return 0;
  };
  const [x, y] = [split(a), split(b)];
  return part(x[0]!, y[0]!) || part(x[1]!, y[1]!) || part(x[2]!, y[2]!);
}

/** The same problem across scans and small updates: kind, place and package, never the version or the image's tag. */
export function findingKey(f: Finding): string {
  if (f.kind === 'kernel') return 'kernel';
  const names = [f.image, ...(f.images ?? [])].filter((x): x is string => !!x);
  const image = f.image ? imageName(f.image) : '';
  const target = SYSTEM_TARGET.test(f.target) || names.includes(f.target) ? '' : f.target;
  return [f.kind, image, target, f.pkg, ...(f.place ? [f.place] : [])].join('|');
}
export const portKey = (p: { proto: string; port: number; to?: number; what?: string }): string => `port|${p.proto}/${p.port}${p.to ? `-${p.to}` : ''}|${p.what ?? ''}`;

const RANK: Record<string, number> = { CRITICAL: 3, HIGH: 2, MEDIUM: 1, LOW: 0 };
const rank = (s?: string) => RANK[s ?? ''] ?? 0;

/** Accepted and not worse since: not newly reachable, no newly exploited CVE, no higher severity,
 *  not in another person's containers. */
export function stillAccepted(f: Finding, accepted: Accepted[], now: number): Accepted | undefined {
  const key = findingKey(f);
  return accepted.find(
    (a) => a.key === key && a.until > now && !(f.exposed && !a.exposed) && rank(f.severity) <= rank(a.severity) && f.kev.every((c) => a.kev?.includes(c)) && (f.owners ?? []).every((o) => !a.owners || a.owners.includes(o)),
  );
}

export const isEmergency = (f: Finding): boolean => f.kev.length > 0 && f.exposed;

/**
 * The update on offer that may fix a finding. Of a system package only one that reaches every fixed version counts;
 * a program inside a package names its own library's version, so there any newer package may be it. Pure.
 */
export function updateFor(f: Finding, updates: Updates | null, now: number): { at?: number } | null {
  // Without a fresh list nobody knows whether a fix is on its way.
  if (!f.system || f.held || !updates?.on || now - updates.at >= DAY) return null;
  const fixes = (to: string) => !SYSTEM_TARGET.test(f.target) || f.fixed.every((v) => compareDeb(to, v) >= 0);
  const waits = updates.waiting.find((u) => u.pkg === f.system);
  if (waits) return fixes(waits.to) ? { at: waits.until } : null;
  const ready = updates.now.find((u) => u.pkg === f.system);
  return ready && fixes(ready.to) ? {} : null;
}

/** One `act` finding → what happens. The first rule that fits wins. */
export function triage(f: Finding, c: TriageContext): Verdict {
  if (isEmergency(f)) return { kind: 'emergency' };
  const accepted = stillAccepted(f, c.accepted, c.now);
  if (accepted) return { kind: 'quiet', quiet: { why: 'accepted', until: accepted.until } };
  const key = findingKey(f);
  const since = c.since[key] ?? c.now;
  if (f.kind === 'kernel') return f.fixed.length && c.now - since <= OVERDUE ? { kind: 'quiet', quiet: { why: 'reboot' } } : { kind: 'ask' };
  if (f.kind === 'image') return { kind: 'ask' };
  const update = updateFor(f, c.updates, c.now);
  if (update) {
    const due = (c.fixSince?.[key] ?? c.now) + (c.updates?.days ?? 3) * DAY + OVERDUE;
    return c.now <= due ? { kind: 'quiet', quiet: { why: 'update', ...(update.at && update.at > c.now ? { at: update.at } : {}) } } : { kind: 'ask' };
  }
  if (!f.kev.length && rank(f.severity) < RANK.CRITICAL) {
    if (f.dreamshift) return { kind: 'quiet', quiet: { why: 'no-version', from: 'dreamshift' } };
    const known = f.system && !f.held && !c.aptStale && c.updates?.on && c.now - c.updates.at < DAY;
    // The distribution names a fixed version but apt offers none: a slow mirror for a few days, then something is wrong.
    const missing = SYSTEM_TARGET.test(f.target) && f.fixed.length > 0;
    if (known && (!missing || c.now - since <= OVERDUE)) return { kind: 'quiet', quiet: { why: 'no-version', from: 'system' } };
  }
  return { kind: 'ask' };
}

/**
 * Ports open to the internet nobody has judged: not Dreamshift's own and not accepted for the same program. A container's
 * port counts as the container's (every one is held by the same Docker helper), also when ufw says it is closed.
 */
export function portsToAsk(scan: Pick<Scan, 'ports' | 'containers'>, accepted: Accepted[], now: number): (Scan['ports'][number] & { to?: number })[] {
  const ok = new Set(accepted.filter((a) => a.until > now).map((a) => a.key));
  const published = (scan.containers ?? []).flatMap((c) => c.published.map((p) => ({ ...p, exposure: 'open', what: `${c.owner}/${c.name} (${imageName(c.image)})` })));
  // Docker's own helpers hold a container's port; another program may have the same one on another address.
  const ofContainer = (p: { proto: string; port: number; what?: string }) => /^(docker-proxy|rootlesskit)$/.test(p.what ?? '') && published.some((c) => c.proto === p.proto && p.port >= c.port && p.port <= (c.to ?? c.port));
  const seen = new Set<string>();
  return [...scan.ports.filter((p) => !ofContainer(p)), ...published].filter((p) => {
    const key = portKey(p);
    if (p.exposure !== 'open' || ('own' in p && p.own) || ok.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
