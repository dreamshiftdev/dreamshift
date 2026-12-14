import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickInFlight } from './stackpick.ts';

test('picks go out one at a time, whatever the card (#3097)', () => {
  assert.equal(pickInFlight(new Set()), false, 'idle: a pick goes out');
  assert.equal(pickInFlight(new Set(['a'])), true, 'card A in flight: any pick waits, even for another card');
});
