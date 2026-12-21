// computeragent.cjs command previews (commandPreview, confirmText): long commands keep whole emoji at their limits.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const a = require('./computeragent.cjs');

test('a long command preview and full command keep whole emoji at their limits', () => {
  const preview = a.commandPreview(`${'x'.repeat(139)}\u{1F600}tail`);
  assert.equal(preview.cut, true);
  assert.ok(preview.text.startsWith('x'.repeat(139)), JSON.stringify(preview.text));
  assert.ok(preview.text.isWellFormed(), JSON.stringify(preview.text));

  const command = `${'y'.repeat(19_999)}\u{1F600}${'tail'.repeat(2000)}`;
  const full = a.confirmText({ task: { id: 't1' }, command, kind: 'run' }).full;
  assert.ok(full && full.startsWith('y'.repeat(19_999)));
  assert.ok(full.isWellFormed(), 'the full command has no lone surrogate');
});
