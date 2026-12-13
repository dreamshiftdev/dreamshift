import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDecision } from './decision.ts';

test('parseDecision: valid continue, answer and escalate decisions', () => {
  assert.deepEqual(
    parseDecision(JSON.stringify({ action: 'continue', message: 'Go on with the work.', reason: 'not done', stuck: true, bug: '  crash  ' })),
    { action: 'continue', message: 'Go on with the work.', reason: 'not done', stuck: true, card: false, bug: 'crash' },
  );
  assert.deepEqual(
    parseDecision(`Decision:\n${JSON.stringify({ action: 'answer', message: 'Use option A.', reason: 'matches config' })}`),
    { action: 'answer', message: 'Use option A.', reason: 'matches config', stuck: false, card: false, bug: undefined },
  );
  assert.deepEqual(
    parseDecision(JSON.stringify({ action: 'escalate', message: '', reason: 'Sam decides.', card: true })),
    { action: 'escalate', message: '', reason: 'Sam decides.', stuck: false, card: true, bug: undefined },
  );
});

test('parseDecision: continue/answer with non-string, missing or empty message escalates', () => {
  const badMessages: unknown[] = [['Go on'], 42, { text: 'Go on' }, null, undefined, '', '   '];
  for (const action of ['continue', 'answer'] as const) {
    for (const message of badMessages) {
      const d = parseDecision(JSON.stringify({ action, message, reason: 'not done' }));
      assert.equal(d.action, 'escalate', `${action} with message=${JSON.stringify(message)}`);
      assert.equal(d.message, '');
      assert.equal(d.reason, 'not done');
      assert.equal(d.card, false);
    }
  }
});

test('parseDecision: non-string reason becomes empty string (or fallback when escalated)', () => {
  for (const reason of [['why'], 123, { text: 'why' }, null]) {
    const valid = parseDecision(JSON.stringify({ action: 'continue', message: 'Go on.', reason }));
    assert.equal(valid.action, 'continue');
    assert.equal(valid.message, 'Go on.');
    assert.equal(valid.reason, '');

    const esc = parseDecision(JSON.stringify({ action: 'escalate', message: ['bad'], reason }));
    assert.equal(esc.action, 'escalate');
    assert.equal(esc.message, '');
    assert.equal(esc.reason, '');

    const downgraded = parseDecision(JSON.stringify({ action: 'continue', message: ['Go on'], reason }));
    assert.equal(downgraded.action, 'escalate');
    assert.equal(downgraded.message, '');
    assert.equal(downgraded.reason, 'The orchestrator gave no clear decision.');
  }
});

test('parseDecision: invalid JSON, non-object JSON or unknown action escalates', () => {
  for (const raw of ['', 'not json', '[]', 'null', '42', JSON.stringify({ action: 'retry', message: 'again' })]) {
    assert.deepEqual(parseDecision(raw), {
      action: 'escalate',
      message: '',
      reason: 'The orchestrator gave no clear decision.',
    });
  }
});

test('parseDecision: braces in the text around the JSON do not hide the decision', () => {
  const reply = 'I looked at {the tests}: {"action":"continue","message":"Run the {unit} tests"} and {that} is it.';
  assert.deepEqual(parseDecision(reply), { action: 'continue', message: 'Run the {unit} tests', reason: '', stuck: false, card: false, bug: undefined });
  const fenced = 'Before {x}\n```json\n{"action":"answer","message":"Yes, use port 5270","reason":"asked"}\n```';
  assert.equal(parseDecision(fenced).action, 'answer');
  assert.equal(parseDecision(fenced).message, 'Yes, use port 5270');
  // A decision that comes later replaces an example quoted earlier.
  const two = 'Example: {"action":"escalate"} Decision: {"action":"continue","message":"go on"}';
  assert.equal(parseDecision(two).action, 'continue');
  // Still nothing to act on when no balanced object has a known action.
  assert.equal(parseDecision('{oops} {"action":"retry","message":"x"}').reason, 'The orchestrator gave no clear decision.');
});
