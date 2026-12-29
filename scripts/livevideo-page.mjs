#!/usr/bin/env node
// The phone apps' live view video page (web/livevideo.html, copied into both apps) runs the web's own reconnect rule
// (web/videoretry.ts, with the waits of web/mediaretry.ts) as text between two marker lines: a page inside an app has
// nothing to import from. `--write` puts the current rule in; `pnpm test` fails when the page has another one
// (scripts/livevideo-page.test.mjs), so a change to the rule reaches the phones in the same PR.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RETRY_DELAYS, retryDelay } from '../web/mediaretry.ts';
import * as rule from '../web/videoretry.ts';

export const PAGE = fileURLToPath(new URL('../web/livevideo.html', import.meta.url));
const RULE = /(\/\/ Made by scripts\/livevideo-page\.mjs .*\n)[^]*?(\/\/ End of web\/videoretry\.ts\.\n)/;

/** The page with the current rule in it. */
export function withRule(page) {
  if (!RULE.test(page)) throw new Error('web/livevideo.html has no place for the rule (its two marker lines).');
  // Node blanks the types out when it loads a .ts file, so a function's own text is plain JavaScript with gaps.
  const text = Object.entries({ RETRY_DELAYS, retryDelay, ...rule })
    .map(([name, v]) => (typeof v === 'function' ? String(v).replace(/(?<=\S) {2,}/g, ' ') : `const ${name} = ${JSON.stringify(v)};`))
    .join('\n');
  return page.replace(RULE, (_, from, to) => `${from}${text}\n${to}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = withRule(fs.readFileSync(PAGE, 'utf8'));
  if (process.argv.includes('--write')) {
    fs.writeFileSync(PAGE, out);
    console.log('wrote web/livevideo.html');
  } else process.stdout.write(out);
}
