// The one mask for keys, tokens and passwords in a text before it is stored, logged or sent. The service uses it
// through server/secretmask.ts (tool call arguments, handover transcripts, stderr tails, the sign-in log, bug reports);
// the memory store masks every note it puts into its trash with it (memstore.mjs). A command-line flag added here, or a
// key format added to keyformats.mjs, is hidden everywhere. Pure, no dependencies but keyformats.mjs. Tested in
// server/secretmask.test.ts.

import { keyPattern } from './keyformats.mjs'

/** Keys and tokens by their known prefix, the one list in kit/lib/keyformats.mjs (also cut short: `any`). */
const PREFIX_KEYS = keyPattern('any');
// A value already masked (`[secret]` in bug reports, `[hidden]` elsewhere) is not masked again.
// The scheme starts at a word's edge and is short: from every letter of a long run it would scan the run again.
const URL_PASSWORD = /((?<![a-zA-Z0-9+.-])[a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/[^:\s/@"']*:)(?!\[(?:secret|hidden)\])([^\s/@"']+)@/g;
const AUTH_SCHEME = /\b((?:[Bb]earer|Basic)\s+)(?!\[(?:secret|hidden)\])([^\s"',;]{8,})/g;
// A quoted value, here and below, ends at the quote it began with, backslashes included: \"…\" is JSON in JSON. A line
// that was cut may have none. A name that ends in _PWD / -PWD (MYSQL_PWD) is a password; a plain PWD or OLDPWD is the
// shell's folder. The name starts where no name character is before it: from every word of a long run of words with
// hyphens ("eyJ-eyJ-…") the lazy name would scan the rest of the run again. The one difference to a `\b` start: a
// name may begin with its hyphen after a space, quote or other non-word character, so a flag " -pwd=…", " --pwd=…" or
// a key "-pwd": … is hidden too (`\b` cannot start before that hyphen, and "pwd" alone is the folder).
const KEY_VALUE = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]*?(?:api[_-]?key|secret[_-]?(?:access[_-]?)?key|private[_-]?key|passphrase|token|secret|password|passwd|pass|[_-]pwd|authorization|cookie|session)(?:\\*["'])?\s*[:=]\s*(?:[^\s\w"',;]*(?:Bearer|Basic|Token|Digest|ApiKey|Api-Key|Negotiate|NTLM)\s+)?)(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\\+["'])[^\s"',;]{6,})/gim;
// A secret flag with a space before its value, as command lines write it ("--password hunter2"; the `=` form is
// KEY_VALUE's). The flag's name ends in the secret word ("--admin-password", "--github-token"), so "--max-tokens 4096"
// and "--token-count 5" stay; a next flag is no value. keytool writes one dash ("-storepass", "-srckeypass").
const SECRET_FLAG = /(?<![\w-])(--(?:[a-z0-9]+-)*(?:password|passwd|passphrase|(?:secret|private)-?key|secret|token|api-?key|apikey)(?![\w-])\s+|-(?:src|dest)?(?:store|key)pass\s+)(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\[(?:secret|hidden)\]|-|\\+["'])[^\s"',;]+)/gim;
// "gh secret set NAME --body X" (or -b X, --body=X): the secret's value.
const GH_SECRET = /(\bgh\s+secret\s+set\b[^\r\n]*?\s(?:--body|-b)(?:\s+|=))(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\[(?:secret|hidden)\]|-|\\+["'])[^\s"',;]+)/gm;
// A .netrc entry, on one line or several: "machine host login name password X" (also "default …").
const NETRC = /(\b(?:machine\s+\S+|default)(?:\s+(?:login|account|port)\s+\S+)*\s+password\s+)(?!\[(?:secret|hidden)\])(\S+)/g;
// curl's "-u name:password" / "--user name:password": the password part. Only after curl: "docker run -u 1000:1000" is ids.
const CURL_USER = /(\bcurl\b[^\r\n]*?\s(?:-u\s*|--user[\s=]+)(?:\\*["'])?[^\s:"']*:)(?!\[(?:secret|hidden)\])([^\s"']+)/g;
// A password flag of a command line that has no long name with the secret word, only inside that command (up to ; & |
// or the line's end): the MySQL tools' -p written onto the flag ("mysql -u app -pX"; "-p" alone asks for it, "-P 3306"
// is the port), sshpass -p, docker/podman login -p and redis-cli -a / --pass. "ssh -p 22", "mkdir -p" and
// "docker run -p 8080:80" stay.
const CLI_PASS_BEFORE = [
  String.raw`\b(?:mysql|mysqldump|mysqladmin|mysqlimport|mysqlshow|mysqlcheck|mysqlpump|mariadb(?:-dump|-admin|-import|-show|-check)?)(?![\w-])[^\r\n;&|]*?\s-p(?=\S)`,
  String.raw`\bsshpass(?:\s+-(?:[fdP]\s*\S+|[ehvV]))*\s+-p\s*`,
  String.raw`\b(?:docker|podman|nerdctl)\s+login\b[^\r\n;&|]*?\s-p\s*`,
  String.raw`\bredis-cli\b[^\r\n;&|]*?\s(?:-a|--pass)\s+`,
].join('|');
const CLI_PASS = new RegExp(String.raw`((?:${CLI_PASS_BEFORE}))(?:(\\*["'])(?!\2).+?(?:(?<!\\)\2|$)|(?!\[(?:secret|hidden)\]|-)[^\s"';&|]+)`, 'g');

/**
 * The text with every key, token and password replaced by `label`: known key prefixes, the value after Bearer/Basic, a
 * password in a URL, `name=value` and `"name": "value"` pairs whose name says secret, secret flags of command lines
 * (`--password x`, `gh secret set … --body x`, `curl -u user:x`, `mysql -px`, `sshpass -p x`), .netrc entries. What
 * names the value (the flag, "Bearer ", the key's name, its quotes) stays, so the reader still sees what it was.
 */
export function maskSecrets(text, label = '[hidden]') {
  const quoted = (_, before, quote = '') => `${before}${quote}${label}${quote}`;
  const kept = (_, before) => `${before}${label}`;
  return text
    .replace(PREFIX_KEYS, label)
    .replace(URL_PASSWORD, (_m, before) => `${before}${label}@`)
    .replace(SECRET_FLAG, quoted)
    .replace(GH_SECRET, quoted)
    .replace(NETRC, kept)
    .replace(CURL_USER, kept)
    .replace(CLI_PASS, quoted)
    .replace(KEY_VALUE, quoted)
    .replace(AUTH_SCHEME, kept);
}
