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
export type Accepted = { key: string; at: number; until: number; by?: string; label?: string; severity?: string; exposed?: boolean; kev?: string[] };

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
  rebootRequired?: boolean;
};

const imageName = (image: string) => image.replace(/@.*$/, '').replace(/:[^/:]+$/, '');

/** The same problem across scans and small updates: kind, place and package, never the version or the image's tag. */
export function findingKey(f: Finding): string {
  if (f.kind === 'kernel') return 'kernel';
  const names = [f.image, ...(f.images ?? [])].filter((x): x is string => !!x);
  const image = f.image ? imageName(f.image) : '';
  // Trivy names a system's own packages "<host or image> (ubuntu 24.04)".
  const system = / \([a-z]+ [\d.]+\)$/i.test(f.target);
  const target = system || names.includes(f.target) ? '' : f.target;
  return [f.kind, image, target, f.pkg].join('|');
}
export const portKey = (p: { proto: string; port: number; what?: string }): string => `port|${p.proto}/${p.port}|${p.what ?? ''}`;

const RANK: Record<string, number> = { CRITICAL: 3, HIGH: 2, MEDIUM: 1, LOW: 0 };
const rank = (s?: string) => RANK[s ?? ''] ?? 0;

/** Accepted and not worse since: not newly reachable, no newly exploited CVE, no higher severity. */
export function stillAccepted(f: Finding, accepted: Accepted[], now: number): Accepted | undefined {
  const key = findingKey(f);
  return accepted.find(
    (a) => a.key === key && a.until > now && !(f.exposed && !a.exposed) && rank(f.severity) <= rank(a.severity) && f.kev.every((c) => a.kev?.includes(c)),
  );
}

export const isEmergency = (f: Finding): boolean => f.kev.length > 0 && f.exposed;

/** One `act` finding → what happens. The first rule that fits wins. */
export function triage(f: Finding, c: TriageContext): Verdict {
  if (isEmergency(f)) return { kind: 'emergency' };
  const accepted = stillAccepted(f, c.accepted, c.now);
  if (accepted) return { kind: 'quiet', quiet: { why: 'accepted', until: accepted.until } };
  const since = c.since[findingKey(f)] ?? c.now;
  const inTime = (from: number) => c.now - from <= OVERDUE;
  if (f.kind === 'kernel') {
    return (f.fixed.length || c.rebootRequired) && inTime(since) ? { kind: 'quiet', quiet: { why: 'reboot' } } : { kind: 'ask' };
  }
  if (f.kind === 'image') return { kind: 'ask' };
  // Without a fresh list of updates nobody knows whether a fix is on its way.
  const list = c.updates?.on && c.now - c.updates.at < DAY ? c.updates : null;
  if (f.system && list) {
    const waits = list.waiting.find((u) => u.pkg === f.system);
    if (waits && waits.until > c.now) return { kind: 'quiet', quiet: { why: 'update', at: waits.until } };
    const ready = waits ?? list.now.find((u) => u.pkg === f.system);
    if (ready) {
      const at = waits ? waits.until : 'since' in ready && ready.since ? ready.since + (list.days ?? 3) * DAY : since;
      return inTime(Math.max(at, since)) ? { kind: 'quiet', quiet: { why: 'update' } } : { kind: 'ask' };
    }
  }
  if (!f.kev.length && rank(f.severity) < RANK.CRITICAL) {
    if (f.dreamshift) return { kind: 'quiet', quiet: { why: 'no-version', from: 'dreamshift' } };
    if (f.system && list) return { kind: 'quiet', quiet: { why: 'no-version', from: 'system' } };
  }
  return { kind: 'ask' };
}

/** Ports open to the internet nobody has judged: not Dreamshift's own and not accepted for the same program. */
export function portsToAsk(scan: Scan, accepted: Accepted[], now: number): Scan['ports'] {
  const ok = new Set(accepted.filter((a) => a.until > now).map((a) => a.key));
  const seen = new Set<string>();
  return scan.ports.filter((p) => {
    const key = portKey(p);
    if (p.exposure !== 'open' || p.own || ok.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
