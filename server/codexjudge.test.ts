// The Codex judge's event reading (codexjudge.ts): its own comment says the CLI's runtime values need not match the
// SDK types, so a malformed event must never throw a TypeError. Pure: codexjudge.ts imports only a type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexJudgeTiming, codexOneShotText } from './codexjudge.ts';

const stream = (...events: object[]) => (async function* () { for (const e of events) yield e; })() as never;

test('the timing survives an event without its item', () => {
  const timing = codexJudgeTiming();
  timing.modelReady();
  timing.starting('sdk');
  assert.doesNotThrow(() => timing.observe({ type: 'item.completed' } as never));
  assert.equal(timing.snapshot().lastEvent, 'item.completed');
  assert.equal(timing.snapshot().stage, 'turn');
});

test('a malformed failure event is a plain Error, not a TypeError', async () => {
  await assert.rejects(codexOneShotText(stream({ type: 'turn.failed' }), 'sdk'), (e: Error) => !(e instanceof TypeError) && !!e.message);
  await assert.rejects(codexOneShotText(stream({ type: 'error' }), 'app-server'), (e: Error) => !(e instanceof TypeError) && !!e.message);
  // An item without a text is no message: the earlier text stays.
  assert.equal(await codexOneShotText(stream({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }, { type: 'item.completed' }), 'sdk'), 'ok');
});
