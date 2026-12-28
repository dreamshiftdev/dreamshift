'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pageNav } = require('./pagenav.cjs');
const { cases } = require('../web/pagenav.cases.json');

// The cases the phones run too (PageNav.swift, PageNav.kt).
test('pagenav cases: a page of a task\'s files stays at its own address; elsewhere only on a click', () => {
  assert.ok(cases.length > 10);
  for (const c of cases) assert.equal(pageNav(c.page, c.to, c.click), c.expect, c.name);
});
