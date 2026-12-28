// Notes state rules, not history (CLAUDE.md "Feature notes"): no PR or issue number (#1234) in a .claude/rules note or in
// the free text of design/parity-exceptions.json (why, reviewWhen, review). git log keeps the history. An exception's
// `decision` is the reference to the decision itself and may name the card of a pull request. Not a number of ours:
// React's error codes ("error #185") and another project's issue (nodejs/node#64833).
// scans: .claude/rules/** design/parity-exceptions.json
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const NUMBER = /(?<![\w/.-])(?<!error )#[1-9]\d{2,}\b/g;
const FREE_TEXT = ['why', 'reviewWhen', 'review'];

/** The PR or issue numbers in `text`, as `where: #1234`. */
function numbersIn(text, where) {
  return text.split('\n').flatMap((line, i) => [...line.matchAll(NUMBER)].map((m) => `${where}${text.includes('\n') ? `:${i + 1}` : ''}: ${m[0]}`));
}

test('finds PR and issue numbers, not error codes or other projects', () => {
  assert.deepEqual(numbersIn('never ends (#1322). PR #650 and issue #1127', 'n'), ['n: #1322', 'n: #650', 'n: #1127']);
  assert.deepEqual(numbersIn('React error #185, nodejs/node#64833, `#12`, #/settings, color #000', 'n'), []);
});

test('no PR or issue numbers in rules notes or in the parity register', () => {
  const found = globSync('.claude/rules/**/*.md').flatMap((f) => numbersIn(readFileSync(f, 'utf8'), f));
  const register = JSON.parse(readFileSync('design/parity-exceptions.json', 'utf8'));
  for (const [id, e] of Object.entries(register)) for (const k of FREE_TEXT) if (typeof e[k] === 'string') found.push(...numbersIn(e[k], `design/parity-exceptions.json ${id}.${k}`));
  assert.deepEqual(found, [], 'Say the rule, not the history: drop the number (git log has it).');
});
