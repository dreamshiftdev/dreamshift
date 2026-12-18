// The Codex token broker: a teammate's Codex runs on the owner's shared ChatGPT sign-in without a copy of it.
//
// A ChatGPT refresh token can be used once. A copy of the owner's auth.json (deploy/taskdesk-as --shared-from) that
// renews itself leaves the owner's original with a used refresh token, and both are signed out. So a teammate's
// app-server turn and Codex calls run in their own Codex home with no auth.json in it, and Dreamshift hands Codex the
// owner's access token through Codex's external sign-in (`account/login/start` type `chatgptAuthTokens`, which needs
// `experimentalApi`). When the token is about to expire, or Codex asks for a new one
// (`account/chatgptAuthTokens/refresh`), the broker renews the owner's own login as the owner (codexfresh.ts
// `renewNow`: Codex's own refresh, one at a time per login) and reads the new token. The owner's auth.json stays the only
// holder of the refresh token. Only `codex exec` (the fallback transport) still runs on a copy; codexfresh.ts keeps
// that copy young.
import type { Provider } from './providers.ts';
import { accountOf, dropCodexCopy, readCodexTokens } from './providers.ts';
import { personOf, renewNow } from './codexfresh.ts';
export type { CodexAuth, CodexTokens } from './codexauth.ts';

import type { CodexAuth, CodexTokens } from './codexauth.ts';

type Read = CodexTokens & { exp: number | null };
export type TokenDeps = {
  read: (person: string, account?: string) => Promise<Read | null>;
  renew: (p: Pick<Provider, 'id' | 'kind'>, person: string) => Promise<boolean>;
  now: () => number;
};

/** A token this close to its expiry is renewed before it goes to Codex. */
export const EXPIRY_MARGIN_MS = 5 * 60_000;
/** A read token is used again for at most this long (the owner's own Codex may renew the file meanwhile). */
const CACHE_MS = 10 * 60_000;
/** After a renewal, a refresh request within this time only reads the file again (several turns asking at once). */
const RENEWED_RECENTLY_MS = 60_000;

const cache = new Map<string, { tokens: Read; at: number }>();
const renewedAt = new Map<string, number>();

const liveDeps: TokenDeps = { read: readCodexTokens, renew: renewNow, now: Date.now };

function fresh(r: Read | null, now: number): r is Read {
  return !!r && (r.exp === null || r.exp - now > EXPIRY_MARGIN_MS);
}

const strip = (r: Read): CodexTokens => ({ accessToken: r.accessToken, chatgptAccountId: r.chatgptAccountId, chatgptPlanType: r.chatgptPlanType });

/** The shared sign-in of `p` from `person` (the owner) for a teammate's Codex. Never copies a file. */
export function sharedCodexAuth(p: Pick<Provider, 'id' | 'kind'>, person: string, deps: TokenDeps = liveDeps): CodexAuth {
  const key = `${person}/${p.id}`;
  const account = accountOf(p as Provider);
  const signedOut = () => new Error(`The shared ${p.id === 'codex' ? 'Codex' : p.id} sign-in has no valid login: its owner needs to sign in to ChatGPT again.`);
  const read = async (): Promise<Read | null> => {
    const r = await deps.read(person, account);
    if (r) cache.set(key, { tokens: r, at: deps.now() });
    else cache.delete(key);
    return r;
  };
  const renew = async (): Promise<Read> => {
    const last = renewedAt.get(key);
    if (last === undefined || deps.now() - last >= RENEWED_RECENTLY_MS) {
      if (await deps.renew(p, person)) renewedAt.set(key, deps.now());
    }
    const r = await read();
    if (!fresh(r, deps.now())) throw signedOut();
    return r;
  };
  return {
    async tokens() {
      const hit = cache.get(key);
      if (hit && deps.now() - hit.at < CACHE_MS && fresh(hit.tokens, deps.now())) return strip(hit.tokens);
      const r = await read();
      if (fresh(r, deps.now())) return strip(r);
      if (!r) throw signedOut();
      return strip(await renew());
    },
    async refresh() {
      cache.delete(key);
      return strip(await renew());
    },
  };
}

/** The broker for a turn whose sign-in is shared from the Linux user `sourceLinuxUser`; null when that is nobody here. */
export function sharedCodexAuthFrom(p: Pick<Provider, 'id' | 'kind'>, sourceLinuxUser: string): CodexAuth | null {
  const person = personOf(sourceLinuxUser);
  return person ? sharedCodexAuth(p, person) : null;
}

/** Folders already checked for an old copy since the start: `<person>/<folder>`. */
const noCopy = new Set<string>();

/** Before a brokered Codex runs in `person`'s shared folder: removes an old copy of the sign-in there, once per folder
 *  until a copy is made again (`copyMade`). Throws when the copy cannot be removed: Codex must not run on it. */
export async function ensureNoCopy(person: string, folder: string, drop: (person: string, folder: string) => Promise<boolean> = dropCodexCopy): Promise<void> {
  const key = `${person}/${folder}`;
  if (noCopy.has(key)) return;
  if (!await drop(person, folder)) throw new Error('Dreamshift could not prepare the shared Codex sign-in (an old copy is still there).');
  noCopy.add(key);
}

/** A `codex exec` turn copied the sign-in into the folder again (the fallback transport). */
export function copyMade(person: string, folder: string) {
  noCopy.delete(`${person}/${folder}`);
}

/** Test hook. */
export function resetCodexTokens() {
  cache.clear();
  renewedAt.clear();
  noCopy.clear();
}
