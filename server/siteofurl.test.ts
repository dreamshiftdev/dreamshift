// A careful site URL with a trailing dot (https://www.cloudflare.com./login) is still routed through the careful
// exit by SiteProxy (upstreamFor strips the trailing dot), so careful-mode pacing must recognise the same site.
// Before the fix siteOfUrl compared the raw hostname with the trailing dot, returned null, and the agent got no pacing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOfUrl } from './browsernet.ts';
import { SiteProxy } from './browserproxy.ts';

test('siteOfUrl and the proxy agree on a careful site written with a trailing dot', () => {
  const proxy = new SiteProxy();
  proxy.configure({ fallback: null, routes: [{ proxy: 'http://127.0.0.1:25346', sites: ['cloudflare.com'] }], exits: {}, routesFile: null });
  assert.equal(proxy.upstreamFor('www.cloudflare.com.'), 'http://127.0.0.1:25346', 'the proxy routes it through careful');
  assert.equal(siteOfUrl('https://www.cloudflare.com./login', ['cloudflare.com']), 'cloudflare.com', 'so pacing must see the careful site');
  assert.equal(siteOfUrl('https://cloudflare.com./', ['cloudflare.com']), 'cloudflare.com');
  assert.equal(siteOfUrl('https://evilmiles-and-more.com./', ['miles-and-more.com']), null, 'look-alike stays unmatched');
});
