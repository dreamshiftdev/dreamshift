import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedSite, cookiesForSite, isPublicSuffix, normSite, onSite, siteOf, sitesOf, storageForSite, type Cookie } from './sitefilter.ts';

test('siteOf: the registrable site of a host', () => {
  assert.equal(siteOf('.app.stripe.com'), 'stripe.com');
  assert.equal(siteOf('dashboard.stripe.com'), 'stripe.com');
  assert.equal(siteOf('a.b.example.co.uk'), 'example.co.uk');
  assert.equal(siteOf('www.example.com.au'), 'example.com.au');
  assert.equal(siteOf('alice.github.io'), 'alice.github.io');
  assert.equal(siteOf('preview-123.myapp.vercel.app'), 'myapp.vercel.app');
  assert.equal(siteOf('localhost'), 'localhost');
  assert.equal(siteOf('127.0.0.1'), '127.0.0.1');
});

test('normSite: what the person types', () => {
  assert.equal(normSite('https://Dashboard.Stripe.com/login?x=1'), 'stripe.com');
  assert.equal(normSite('stripe.com'), 'stripe.com');
  assert.equal(normSite(' app.linear.app/team '), 'linear.app');
  assert.equal(normSite(''), null);
  assert.equal(normSite('no spaces.com x'), null);
  assert.equal(normSite('localhost'), null);
});

test('a public suffix is not a site: every subdomain below it is a different owner', () => {
  for (const suffix of ['github.io', 'vercel.app', 'co.uk', 'com.au', 'https://github.io/alice']) assert.equal(normSite(suffix), null, suffix);
  assert.equal(normSite('alice.github.io'), 'alice.github.io');
  assert.equal(normSite('example.co.uk'), 'example.co.uk');
  assert.equal(isPublicSuffix('github.io'), true);
  assert.equal(isPublicSuffix('co.uk'), true);
  assert.equal(isPublicSuffix('alice.github.io'), false);
  assert.equal(isPublicSuffix('example.co.uk'), false);
  assert.equal(isPublicSuffix('stripe.com'), false);
  // The accept side refuses one too, so a suffix can never collect every subdomain's cookies.
  assert.ok(blockedSite('github.io'));
  assert.ok(blockedSite('co.uk'));
  assert.equal(blockedSite('alice.github.io'), null);
});

test('Google, YouTube and Gmail under a country suffix never leave by handoff either', () => {
  assert.ok(blockedSite('google.de'));
  assert.ok(blockedSite('accounts.google.co.uk'));
  assert.ok(blockedSite('youtube.de'));
  assert.ok(blockedSite('gmail.co.uk'));
  assert.equal(blockedSite('notgoogle.com'), null);
  assert.equal(blockedSite('youtube.example.com'), null, 'a subdomain of another site is not YouTube');
});

test('onSite: the site and its subdomains, nothing that only ends the same', () => {
  assert.equal(onSite('.stripe.com', 'stripe.com'), true);
  assert.equal(onSite('api.stripe.com', 'stripe.com'), true);
  assert.equal(onSite('notstripe.com', 'stripe.com'), false);
  assert.equal(onSite('stripe.com.evil.example', 'stripe.com'), false);
});

const JAR: Cookie[] = [
  { name: 'sid', value: 'secret-1', domain: '.stripe.com', path: '/', httpOnly: true, secure: true, session: false, expires: 2_000_000_000, sameSite: 'Lax' },
  { name: 'csrf', value: 'secret-2', domain: 'dashboard.stripe.com', path: '/', secure: true, session: true, expires: -1 },
  { name: 'gmail', value: 'never', domain: '.google.com', path: '/', httpOnly: true },
  { name: 'bank', value: 'never', domain: 'online.bank.example', path: '/' },
  { name: 'lookalike', value: 'never', domain: 'stripe.com.evil.example', path: '/' },
  { name: 'partitioned', value: 'never', domain: '.stripe.com', path: '/', partitionKey: { topLevelSite: 'https://other.example', hasCrossSiteAncestor: false } },
];

test('cookiesForSite keeps only the site (Storage.getCookies returns the whole profile)', () => {
  const out = cookiesForSite(JAR, 'stripe.com');
  assert.deepEqual(out.map((c) => c.name), ['sid', 'csrf']);
  assert.equal(out[0].expires, 2_000_000_000);
  assert.equal(out[1].expires, undefined, 'a session cookie stays a session cookie');
  assert.equal(out[0].httpOnly, true);
  assert.equal(cookiesForSite(JAR, 'example.org').length, 0);
});

test('sitesOf lists sites with counts; account and email logins are marked', () => {
  const s = sitesOf(JAR);
  assert.deepEqual(s[0], { site: 'stripe.com', cookies: 3, blocked: null });
  assert.ok(s.find((x) => x.site === 'google.com')?.blocked);
  assert.ok(blockedSite('mail.google.com'));
  assert.ok(blockedSite('icloud.com'));
  assert.equal(blockedSite('stripe.com'), null);
});

test('storageForSite: https origins of the site only', () => {
  const out = storageForSite(
    [
      { origin: 'https://dashboard.stripe.com', items: [['a', '1']] },
      { origin: 'http://stripe.com', items: [['b', '2']] },
      { origin: 'https://evil.example', items: [['c', '3']] },
      { origin: 'https://stripe.com/path', items: [['d', '4']] },
    ],
    'stripe.com',
  );
  assert.deepEqual(out, [{ origin: 'https://dashboard.stripe.com', items: [['a', '1']] }]);
});
