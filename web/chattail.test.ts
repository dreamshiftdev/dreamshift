import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tailParam } from './chattail.ts';

test('tail parameter', () => {
  assert.equal(tailParam('60'), 60);
  for (const v of [null, '', '0', '-1', '1.5', 'x', '5000']) assert.equal(tailParam(v), undefined);
});
