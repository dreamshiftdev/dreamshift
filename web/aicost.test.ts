import assert from 'node:assert/strict';
import { test } from 'node:test';
import { money } from './aicost.ts';

const nb = (s: string) => s.replace(/ /g, ' ');

test('money in English: as before, and $1,000 also just under it', () => {
  assert.equal(money(12.5), '$12.50');
  assert.equal(money(3), '$3');
  assert.equal(money(0.125), '$0.13');
  assert.equal(money(1234.56), '$1,235');
  assert.equal(money(999.996), '$1,000');
});

test('money follows the UI language', async () => {
  const { setLang } = await import('./i18n.ts');
  setLang('de');
  try {
    assert.equal(nb(money(12.5)), '12,50 $');
    assert.equal(nb(money(1234.56)), '1.235 $');
    assert.equal(nb(money(3)), '3 $');
  } finally {
    setLang('en');
  }
});
