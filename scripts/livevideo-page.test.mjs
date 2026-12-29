import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGE, withRule } from './livevideo-page.mjs';

// The page itself is read here, not imported (scripts/affected-tests.mjs):
// scans: web/livevideo.html
test('the phone apps’ video page has the current reconnect rule (run: node scripts/livevideo-page.mjs --write)', () => {
  const page = fs.readFileSync(PAGE, 'utf8');
  assert.equal(page, withRule(page), 'web/livevideo.html is out of date: node scripts/livevideo-page.mjs --write');
});
