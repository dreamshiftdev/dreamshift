import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetCap, budgetMax } from './botbudget.ts';

test('a zero monthly budget stays zero in the Spend editor and keeps the base slider range', () => {
  assert.equal(budgetCap(0), 0);
  assert.equal(budgetMax(0), 200);
});

test('positive budgets and the slider range stay as entered', () => {
  assert.equal(budgetCap(50), 50);
  assert.equal(budgetCap(150.5), 150.5);
  assert.equal(budgetMax(50), 200);
  assert.equal(budgetMax(150), 300);
  assert.equal(budgetMax(300), 600);
  assert.equal(budgetCap(-10), 0);
  assert.equal(budgetCap(Number.NaN), 0);
});
