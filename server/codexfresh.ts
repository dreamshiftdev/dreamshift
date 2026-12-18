// Keeps every person's own Codex ChatGPT login fresh, so a copy of it never renews the token.
//
// A ChatGPT refresh token can be used once. Codex renews a login itself once its last renewal is 8 days old. A
// teammate's turn on a shared sign-in runs on a copy of the owner's auth.json (deploy/taskdesk-as --shared-from). If
// that copy renews, the owner's original holds a used refresh token. Both are then signed out: the owner at once, and
// the teammate when the next turn copies the used token back. So the service renews each own login here once it is
// FRESH_DAYS old, through Codex's own refresh (`account/read` with `refreshToken`, renewCodexLogin in providers.ts),
// and the copies always start younger than Codex's 8 days. The login rework replaces this with a central token broker.
import { listPeople } from './people.ts';
import { accountOf, listProviders, loginFileFacts, perPerson, renewCodexLogin } from './providers.ts';
import { recordAuthEvent } from './authevents.ts';

/** Renew an own login once its last renewal is this old (Codex itself renews at 8 days). */
export const FRESH_DAYS = 6;
const DAY = 864e5;
/** How often the round runs, and its first run after the start. */
const EVERY_MS = 3_600_000;
const FIRST_MS = 5 * 60_000;

type Facts = Record<string, string | number | boolean | null>;
export type FreshTarget = { id: string; kind: string; person: string | null };
export type FreshDeps = {
  targets: () => FreshTarget[];
  facts: (t: FreshTarget) => Promise<Facts>;
  renew: (t: FreshTarget) => Promise<boolean>;
  now: () => number;
};

/** Whether a login with these facts needs a renewal now: an own ChatGPT login (a refresh token, no API key) whose last
 *  renewal is FRESH_DAYS old or older. Pure, tested. */
export function needsRenewal(f: Facts, now: number): boolean {
  if (f.exists !== true || f.hasRefreshToken !== true || f.apiKey === true) return false;
  const last = typeof f.lastRefresh === 'number' ? f.lastRefresh : null;
  return last === null || now - last >= FRESH_DAYS * DAY;
}

/** One round: every own Codex login that needs it is renewed, one after the other; each renewal is logged. Returns
 *  the ids renewed (`<person>/<provider>`). Never throws. */
export async function freshRound(deps: FreshDeps): Promise<string[]> {
  const done: string[] = [];
  for (const t of deps.targets()) {
    try {
      const before = await deps.facts(t);
      if (!needsRenewal(before, deps.now())) continue;
      const ageDays = typeof before.lastRefresh === 'number' ? Math.round((deps.now() - before.lastRefresh) / DAY * 10) / 10 : null;
      const ok = await deps.renew(t);
      const after = ok ? await deps.facts(t) : {};
      const moved = typeof after.lastRefresh === 'number' && after.lastRefresh !== before.lastRefresh;
      const event = { provider: 'codex', account: t.id, person: t.person, detail: { ageDays, by: 'codexfresh' } } as const;
      if (ok && moved) {
        recordAuthEvent({ ...event, kind: 'renewed' });
        done.push(`${t.person ?? ''}/${t.id}`);
      } else recordAuthEvent({ ...event, kind: 'renew_failed', reason: ok ? 'Codex answered, but the login file did not change' : 'Codex did not renew the login' });
    } catch (e) {
      console.warn(`[codexfresh] ${t.person ?? ''}/${t.id}: ${(e as Error).message}`);
    }
  }
  return done;
}

/** Every person's every Codex provider (single user: the one person, null). */
function targets(): FreshTarget[] {
  const codex = listProviders().filter((p) => p.kind === 'codex');
  const people: (string | null)[] = perPerson() ? listPeople().map((p) => p.id) : [null];
  return people.flatMap((person) => codex.map((p) => ({ id: p.id, kind: p.kind, person })));
}

const liveDeps: FreshDeps = {
  targets,
  facts: (t) => loginFileFacts(t, t.person),
  renew: (t) => renewCodexLogin(t.person, accountOf(t)),
  now: Date.now,
};

let running = false;
async function round() {
  if (running) return;
  running = true;
  try {
    const done = await freshRound(liveDeps);
    if (done.length) console.log(`[codexfresh] renewed ${done.length} Codex login(s)`);
  } finally {
    running = false;
  }
}

/** Starts the hourly round (index.ts). */
export function startCodexFresh() {
  setTimeout(() => void round(), FIRST_MS).unref();
  setInterval(() => void round(), EVERY_MS).unref();
}
