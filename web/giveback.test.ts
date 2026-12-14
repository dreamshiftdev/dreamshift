import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { asksBack, joinBack } from './giveback.ts';

const { asks, join } = JSON.parse(fs.readFileSync(new URL('./giveback.cases.json', import.meta.url), 'utf8'));

for (const c of asks)
  test(`asksBack: ${c.name}`, () => {
    assert.equal(asksBack(c.backFor, c.me), c.want);
  });

for (const c of join)
  test(`joinBack: ${c.name}`, () => {
    assert.equal(joinBack(c.texts, c.draft), c.want);
  });
