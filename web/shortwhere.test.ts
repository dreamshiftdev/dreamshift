import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortWhere } from './shortwhere.ts';

const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('shortWhere keeps the end of a long path', () => {
  const path = '/var/lib/dreamshift/agents/home/.local/bin/headscale';
  assert.equal(shortWhere(path), `…${path.slice(-39)}`);
  assert.equal(shortWhere(path).length, 40);
  assert.equal(shortWhere(path, 5), `…${path.slice(-4)}`);
});

test('shortWhere leaves a path that fits alone', () => {
  assert.equal(shortWhere('/bin/headscale'), '/bin/headscale');
  const exact = `/${'a'.repeat(39)}`;
  assert.equal(shortWhere(exact), exact);
});

test('shortWhere keeps whole emoji when the cut starts inside a pair', () => {
  const path = '😀'.repeat(25);
  const out = shortWhere(path, 40);
  assert.equal(out, `…${'😀'.repeat(19)}`);
  assert.equal(out.length, 39);
  assert.doesNotMatch(out, loneSurrogate);
  assert.ok(path.endsWith(out.slice(1)));
});

test('shortWhere drops an emoji that would be cut in half', () => {
  const path = `/opt/🚀${'b'.repeat(38)}`;
  const out = shortWhere(path, 40);
  assert.equal(out, `…${'b'.repeat(38)}`);
  assert.equal(out.length, 39);
  assert.doesNotMatch(out, loneSurrogate);
});
