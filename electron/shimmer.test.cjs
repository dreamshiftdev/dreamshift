'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { shimmerCss } = require('./shimmer.cjs');
const { cloudPage, pageState: cloudState } = require('./cloudpage.cjs');
const { offlinePage, pageState: connectState } = require('./connect.cjs');
const { installPage, installState } = require('./install.cjs');

const decodePage = (dataUrl) => decodeURIComponent(dataUrl.split(',')[1]);

test('shimmerCss generates transform-veil CSS with reduced-motion fallback', () => {
  const css = shimmerCss({ duration: '3.2s', easing: 'ease-in-out' });
  assert.match(css, /@keyframes shim \{ from \{ transform:translateX\(-100%\) \} to \{ transform:translateX\(100%\) \} \}/);
  assert.match(css, /animation:shim 3\.2s ease-in-out infinite/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /background-position/);
});

test('desktop standalone pages share the transform-veil shimmer without background-position keyframes', () => {
  const pages = [
    ['cloudpage.cjs', decodePage(cloudPage(cloudState({ step: 'checking' })))],
    ['connect.cjs', decodePage(offlinePage(connectState({ url: 'http://127.0.0.1:5270', reason: { kind: 'connecting' }, mac: true })))],
    ['install.cjs', decodePage(installPage(installState({ phase: 'installing' })))],
  ];
  for (const [name, html] of pages) {
    assert.match(html, /@keyframes shim \{ from \{ transform:translateX\(-100%\) \} to \{ transform:translateX\(100%\) \} \}/, name);
    assert.doesNotMatch(html, /background-position/, name);
  }
});
