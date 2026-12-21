// Prompts handed to the model (prompts.ts): long failure text, gates, sorting rules and writing styles keep whole characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { careRepairPrompt, inboxManagerNote, inboxThreadNote } from './prompts.ts';

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('long failure text, gate, prompt, sorting rules and style notes keep whole characters at their limits', () => {
  const repair = careRepairPrompt({
    n: 'Ann',
    id: 'f1',
    kind: 'job',
    text: `${'f'.repeat(1499)}\u{1F600}tail`,
    cron: '0 9 * * *',
    gate: `${'g'.repeat(499)}\u{1F600}tail`,
    prompt: `${'p'.repeat(2499)}\u{1F600}tail`,
    paused: false,
  });
  assert.ok(repair.includes(`What failed (job): ${'f'.repeat(1499)}\n`));
  assert.ok(repair.includes(`gate \`${'g'.repeat(499)}\``));
  assert.ok(repair.includes(`> ${'p'.repeat(2499)}\n`));
  assert.ok(!LONE.test(repair));

  const rules = `${'r'.repeat(19999)}\u{1F600}tail`;
  const manager = inboxManagerNote(
    'Ann',
    [{ id: 's1', channel: 'email', account: 'ann@example.com', level: 1, styleState: 'ready', style: { text: `${'s'.repeat(3999)}\u{1F600}tail` } }],
    rules,
  );
  assert.ok(manager.includes(`\n${'r'.repeat(19999)}\n`));
  assert.ok(manager.endsWith(`\n${'s'.repeat(3999)}`));
  assert.ok(!LONE.test(manager));

  const thread = inboxThreadNote(
    'Ann',
    { id: 't1', subject: 'Hello', people: ['Bo'] },
    { id: 's1', channel: 'email', account: 'ann@example.com', level: 1, styleState: 'ready', style: { text: `${'w'.repeat(5999)}\u{1F600}tail` } },
    rules,
  );
  assert.ok(thread.includes(`\n${'r'.repeat(19999)}\n`));
  assert.ok(thread.endsWith(`\n${'w'.repeat(5999)}`));
  assert.ok(!LONE.test(thread));
});
