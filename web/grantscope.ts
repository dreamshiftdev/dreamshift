// What a yes to a request of a connector that asks you allows (server/vaultmcp.ts): the approval is per chat, account
// and mode for its minutes, so it covers every later call of that kind, not only the call that asked. Every app shows
// this line on the request, with the asking call's own fields below it as an example. The one rule: web/grantscope.ts,
// its cases web/grantscope.cases.json (web/grantscope.test.ts, ios GrantScopeTests, android GrantScopeTest), ported to
// GrantScope.swift and GrantScope.kt; change the three together.

import { clip } from '../shared/text/clip.ts';

export type GrantScope = { key: string; vars: { account: string; n: number } };

/** The key and values for tr(): writing (which also reads) or reading only, to `account` for `minutes`. */
export function grantScope(mode: string, account: string, minutes: number): GrantScope {
  const key = mode === 'write' ? 'Allows all writes of this chat to {account} for {n} min' : 'Allows all reads of this chat from {account} for {n} min';
  return { key, vars: { account, n: minutes } };
}

/** The line in the person's language, through the caller's tr (useT's). */
export const grantScopeText = (tr: (key: string, vars?: Record<string, string | number>) => string, mode: string, account: string, minutes: number) => {
  const s = grantScope(mode, account, minutes);
  return tr(s.key, s.vars);
};

/** The line in English: the server's pushes (server/tools.ts, routes/sitelogins.ts), which server/push.ts puts into
 *  the person's language with web/i18n/<lang>/server.ts. */
export const grantScopeEnglish = (mode: string, account: string, minutes: number) => {
  const s = grantScope(mode, account, minutes);
  return s.key.replace('{account}', account).replace('{n}', String(minutes));
};

/** A connector request's push body: what a yes allows first, then the chat and the asking call (cut at the end). */
export const grantPushBody = (mode: string, account: string, minutes: number, taskTitle: string, reason: string, max = 220) => clip(`${grantScopeEnglish(mode, account, minutes)} · ${taskTitle}: ${reason}`, max);
