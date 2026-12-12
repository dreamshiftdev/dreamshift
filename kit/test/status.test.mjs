import assert from 'node:assert/strict'
import { test } from 'node:test'
import { section, titleOf } from '../lib/status.mjs'

test('section: names and aliases, in any case', () => {
  assert.equal(section('waitingForYou'), 'waitingForYou')
  assert.equal(section('waiting'), 'waitingForYou')
  assert.equal(section('you'), 'waitingForYou')
  assert.equal(section('WAITING'), 'waitingForYou')
  assert.equal(section('check'), 'checkNow')
  assert.equal(section('checkNow'), 'checkNow')
  assert.equal(section('progress'), 'inProgress')
  assert.equal(section('doing'), 'inProgress')
  assert.equal(section('next'), 'nextUp')
  assert.equal(section('nextUp'), 'nextUp')
  assert.equal(section('note'), 'notes')
  assert.equal(section('notes'), 'notes')
})

test('section: an unknown name throws and lists the sections to use', () => {
  assert.throws(() => section('bogus'), /Unknown section "bogus"\. Use one of: waiting, check, progress, next, notes/)
  assert.throws(() => section(null), /Unknown section/)
  assert.throws(() => section(42), /Unknown section "42"/)
})

test('titleOf: a string is its own title, an object gives title then what', () => {
  assert.equal(titleOf('Title text'), 'Title text')
  assert.equal(titleOf({ title: 'T' }), 'T')
  assert.equal(titleOf({ what: 'W' }), 'W')
  assert.equal(titleOf({ title: null, what: 'W2' }), 'W2')
  assert.equal(titleOf({ title: '' }), '')
  assert.equal(titleOf({}), '')
  assert.equal(titleOf(null), '')
  assert.equal(titleOf(42), '')
})
