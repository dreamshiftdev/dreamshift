import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirOf } from './bidi.ts';

test('dirOf: the first letter decides, so Arabic, Hebrew, Persian and Urdu read right to left', () => {
  assert.equal(dirOf('هل يمكنك مراجعة الملف؟'), 'rtl');
  assert.equal(dirOf('שלום, מה שלומך'), 'rtl');
  assert.equal(dirOf('سلام دنیا'), 'rtl');
  assert.equal(dirOf('کیا حال ہے'), 'rtl');
  assert.equal(dirOf('Hello there'), 'ltr');
});

test('dirOf: a letter after digits or punctuation still decides', () => {
  assert.equal(dirOf('2027: هل هذا صحيح؟'), 'rtl');
  assert.equal(dirOf('1. First step'), 'ltr');
  assert.equal(dirOf('- سلام'), 'rtl');
});

test('dirOf: digits and punctuation alone decide nothing, so the block keeps the direction around it', () => {
  assert.equal(dirOf('123 456'), null);
  assert.equal(dirOf('١٢٣'), null);
  assert.equal(dirOf('؟! ...'), null);
  assert.equal(dirOf(''), null);
});
