// The one mask for keys, tokens and passwords in a text before it is stored, logged or sent: tool call arguments
// (toolcalls.ts), handover transcripts and read_history (sessionhandover.ts), a process's stderr tail (stderrtail.ts),
// the sign-in log (authevents.ts), bug reports (bugreport.ts, which also hides people, emails, IPs and phones) and the
// memory trash (kit/lib/memstore.mjs). Its rules live in kit/lib/secretmask.mjs, so the kit masks the same way; a
// command-line flag added there, or a key format added to kit/lib/keyformats.mjs, is hidden everywhere. Also the one
// home-folder mask (bug reports, the usage classifier's folder). Tested in secretmask.test.ts and bugreport.test.ts.

import { maskSecrets } from '../kit/lib/secretmask.mjs';

export { maskSecrets };

/** maskSecrets with `[hidden]`, as tool calls, handover texts and stderr tails show it. */
export const scrubSecrets = (text: string): string => maskSecrets(text);

/** A word in any case, for the Windows part of HOME_DIRS (Windows folders are case-insensitive, Unix ones are not). */
const anyCase = (word: string) => word.replace(/[a-z]/gi, (c) => `[${c.toUpperCase()}${c.toLowerCase()}]`);
/** A home folder anywhere in a text: /Users/<name>, /home/<name> (as written, not inside a web address, and not
 *  macOS's /Users/Shared), a Windows one in any case (C:\Users\<name>, d:/users/<name>, or JSON-escaped with doubled
 *  backslashes) or a WSL home seen from Windows (\\wsl.localhost\<distro>\home\<name>, \\wsl$\…), with the drive or
 *  share: replaced by ~, it leaves no name (bug reports, a folder that goes to a model). A Windows name may have spaces
 *  (a local account made with a full name, "Alice Smith") when a folder follows it. */
export const HOME_DIRS = new RegExp(
  [
    `\\b[A-Za-z]:[\\\\/]+(?:${anyCase('Users')}|${anyCase('Documents and Settings')})[\\\\/]+(?:[^\\\\/\\s'"]+(?: [^\\\\/\\s'":]+){1,3}(?=[\\\\/])|[^\\\\/\\s'"]+)`,
    `\\\\{2,}${anyCase('wsl')}(?:\\.${anyCase('localhost')}|\\$)\\\\+[^\\\\\\s'"]+\\\\+${anyCase('home')}\\\\+[^\\\\\\s'"]+`,
    `(?<![\\w.-])\\/(?:home|Users)\\/(?!Shared(?:[/\\s'"]|$))[^/\\s'"]+`,
  ].join('|'),
  'g',
);
