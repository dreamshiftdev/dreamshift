import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACHED, fileLine } from './imagerefs.ts';
import { withQuote } from './quote.ts';
import { splitForRestore } from './restore.ts';

test('restoring a file without a caption leaves the reply box empty and keeps one tile', () => {
  const path = '/uploads/report.pdf';
  const restored = splitForRestore(`${ATTACHED}\n${fileLine(path)}`);
  assert.equal(restored.body, '');
  assert.deepEqual(restored.files, [{ path, image: false }]);
});

test('restoring a quoted message keeps the caption and image numbers separate from the files', () => {
  const quote = { who: "the agent's message", excerpt: 'Which one?' };
  const body = 'See [image #1]';
  const raw = [withQuote(body, quote), '', ATTACHED, fileLine('notes.txt'), fileLine('shot.png', 1)].join('\n');
  assert.deepEqual(splitForRestore(raw), { body, quote, files: [{ path: 'shot.png', image: true }, { path: 'notes.txt', image: false }] });
});
