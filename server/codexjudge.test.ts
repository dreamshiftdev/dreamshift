// The Codex judge reads the CLI's JSONL, whose events need not match the SDK types (codexjudge.ts, #5555).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexJudgeTiming, codexOneShotText } from './codexjudge.ts';
import type { CodexTurnEvent } from './codexturn.ts';

async function* stream(events: unknown[]): AsyncIterable<CodexTurnEvent> {
  for (const e of events) yield e as CodexTurnEvent;
}

test('codexOneShotText: the last agent message is the answer', async () => {
  const text = await codexOneShotText(stream([
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'first' } },
    { type: 'item.completed', item: { type: 'reasoning', text: 'thinking' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'yes' } },
    { type: 'turn.completed' },
  ]), 'sdk');
  assert.equal(text, 'yes');
});

test('codexOneShotText: a malformed event never throws a TypeError (#5555)', async () => {
  const malformed = [
    null,
    'not an event',
    {},
    { type: 42 },
    { type: 'item.completed' },
    { type: 'item.completed', item: null },
    { type: 'item.completed', item: { type: 'agent_message' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 7 } },
  ];
  const text = await codexOneShotText(stream([
    { type: 'item.completed', item: { type: 'agent_message', text: 'kept' } },
    ...malformed,
    { type: 'turn.completed' },
  ]), 'app-server');
  assert.equal(text, 'kept');
});

test('codexOneShotText: a failed turn or an error without a message still fails with an Error, not a TypeError', async () => {
  for (const failed of [{ type: 'turn.failed' }, { type: 'turn.failed', error: null }, { type: 'turn.failed', error: { message: 5 } }]) {
    await assert.rejects(codexOneShotText(stream([failed]), 'sdk'), (e: Error) => !(e instanceof TypeError) && e.message === 'Codex turn failed');
  }
  await assert.rejects(codexOneShotText(stream([{ type: 'turn.failed', error: { message: 'model refused' } }]), 'sdk'), /model refused/);
  await assert.rejects(codexOneShotText(stream([{ type: 'error' }]), 'app-server'), (e: Error) => !(e instanceof TypeError) && e.message === 'Codex reported an error');
  await assert.rejects(codexOneShotText(stream([{ type: 'error', message: 'stream lost' }]), 'app-server'), /stream lost/);
  // Exec can recover from an error event: it stays a no-op there.
  assert.equal(await codexOneShotText(stream([{ type: 'error' }, { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }]), 'sdk'), 'ok');
});

test('codexJudgeTiming: a malformed event is counted as unknown, never throws', () => {
  const timing = codexJudgeTiming();
  timing.modelReady();
  timing.starting('app-server');
  for (const e of [null, {}, { type: 'item.completed' }, { type: 'item.completed', item: null }]) timing.observe(e as CodexTurnEvent);
  const snap = timing.snapshot();
  assert.equal(snap.lastEvent, 'item.completed');
  assert.equal(snap.firstMessageMs, undefined);
  timing.observe({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } } as CodexTurnEvent);
  timing.observe({ type: 'turn.completed' } as CodexTurnEvent);
  assert.equal(timing.snapshot().stage, 'after_turn');
  assert.notEqual(timing.snapshot().firstMessageMs, undefined);
  timing.observe({ type: 'something.new' } as unknown as CodexTurnEvent);
  assert.equal(timing.snapshot().lastEvent, 'unknown');
});
