// What a yes to a connector request allows (web/grantscope.ts): every case of web/grantscope.cases.json in every
// language, the same cases the iPhone (GrantScopeTests) and Android (GrantScopeTest) run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grantPushBody, grantScope } from './grantscope.ts';
import { serverTextIn } from './i18n/server.ts';
import { translate, type Lang } from './i18n.ts';

type Case = { name: string; mode: string; account: string; minutes: number; key: string } & Record<Lang, string>;
const cases: Case[] = JSON.parse(readFileSync(new URL('./grantscope.cases.json', import.meta.url), 'utf8')).cases;

test('every case of grantscope.cases.json, in every language', () => {
  assert.ok(cases.length >= 4);
  for (const c of cases) {
    const s = grantScope(c.mode, c.account, c.minutes);
    assert.equal(s.key, c.key, c.name);
    for (const lang of ['en', 'de', 'es', 'fr'] as const) assert.equal(translate(lang, s.key, s.vars), c[lang], `${c.name} (${lang})`);
  }
});

test("a connector request's push says the same, in the person's language (web/i18n/<lang>/server.ts)", () => {
  const w = cases.find((c) => c.mode === 'write')!;
  const r = cases.find((c) => c.mode === 'read')!;
  for (const lang of ['en', 'de', 'es', 'fr'] as const) {
    assert.equal(serverTextIn(lang, grantPushBody(w.mode, w.account, w.minutes, 'Mail the offer', 'gmail_send to: "a@example.com"')), `${w[lang]} · Mail the offer: gmail_send to: "a@example.com"`, lang);
    assert.equal(serverTextIn(lang, grantPushBody(r.mode, r.account, r.minutes, 'Find the booking', 'gmail_search q: "booking"')), `${r[lang]} · Find the booking: gmail_search q: "booking"`, lang);
  }
  // A long call is cut at its end: what a yes allows stays whole.
  const long = grantPushBody('write', 'Gmail', 30, 'Mail', 'x'.repeat(400));
  assert.equal(long.length <= 220, true);
  assert.ok(serverTextIn('de', long).startsWith('Erlaubt 30 Min. alle Schreibzugriffe dieses Chats auf Gmail · Mail: x'));
});
