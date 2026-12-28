import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framePlace, frameWrap, shownAddress } from './framehost.ts';

const O = 'https://box.example.com';
const start = '/preview/AbCdEfGhIjKlMnOpQrStUv/index.html';

test('the page may say where it is only under its own preview token', () => {
  assert.equal(framePlace(start, `${O}/preview/AbCdEfGhIjKlMnOpQrStUv/docs/a.html#x`, O), `${O}/preview/AbCdEfGhIjKlMnOpQrStUv/docs/a.html#x`);
  for (const bad of [
    "javascript:fetch('/api/tasks')",
    `${O}/preview/OtherTokenOtherToken12/x.html`,
    `${O}/api/tasks`,
    'https://evil.example/preview/AbCdEfGhIjKlMnOpQrStUv/x.html',
    'data:text/html,<script>1</script>',
    'not a url',
    `${O}/preview/AbCdEfGhIjKlMnOpQrStUvX/x.html`,
  ])
    assert.equal(framePlace(start, bad, O), null, bad);
});

test('the address bar shows a file as its path in the folder, a web page as its address', () => {
  assert.equal(shownAddress(`${O}/preview/AbCdEfGhIjKlMnOpQrStUv/docs/a%20b.html#x`, start), '/docs/a b.html#x');
  assert.equal(shownAddress(`${O}/preview/AbCdEfGhIjKlMnOpQrStUv/`, start), '/');
  assert.equal(shownAddress('https://example.com/a?b=1', 'https://example.com/'), 'https://example.com/a?b=1');
});

test('a page of a task\'s files always loads inside the frame page, also by the whole address it said it is at', () => {
  const t = '/local-browser/AbCdEfGhIjKlMnOpQrStUv/';
  const wrapped = (p: string) => `${t}_dreamshift/frame.html?u=${encodeURIComponent(p)}`;
  assert.equal(frameWrap(`${t}a.html`, O), wrapped(`${t}a.html`));
  // Reload, Back and Forward use the address the page said (framePlace), a whole one.
  assert.equal(frameWrap(`${O}${t}docs/a.html?x=1#y`, O), wrapped(`${t}docs/a.html?x=1#y`));
  assert.equal(frameWrap(framePlace(`${t}index.html`, `${O}${t}go.html`, O)!, O), wrapped(`${t}go.html`));
  // Another site, another server, a widget's own page: as they are.
  for (const same of ['https://example.org/a.html', `https://other.example${t}a.html`, `${t}chart.widget.html`, `${O}${t}chart.widget.html`, `${O}/s/abc/`])
    assert.equal(frameWrap(same, O), same);
  // A file named like a widget page further down in the folder is a page of the folder like any other.
  for (const deep of [`${t}a/preview/AAAAAAAAAAAAAAAAAAAA/x.widget.html`, `${t}a/local-browser/AAAAAAAAAAAAAAAAAAAA/x.widget.html`, `${t}sub/x.widget.html`])
    assert.equal(frameWrap(deep, O), wrapped(deep), deep);
  assert.equal(frameWrap(`${O}${t}a/preview/AAAAAAAAAAAAAAAAAAAA/x.widget.html`, O), wrapped(`${t}a/preview/AAAAAAAAAAAAAAAAAAAA/x.widget.html`));
});
