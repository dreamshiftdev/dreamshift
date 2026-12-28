import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calendarDays, dateText, dayText, otherYear, stampText, weekdayText } from './dayyear.ts';
import { dayMonth } from './ago.ts';
import { langLocale, type Lang } from './i18n.ts';

type Case = { name: string; lang: Lang; day?: string; year?: boolean; weekday?: string; stamp?: string; now?: string; want: string };
const { cases } = JSON.parse(readFileSync(new URL('./datetext.cases.json', import.meta.url), 'utf8')) as { cases: Case[] };
// A wall-clock time of this computer's zone, as the phones' tests read it in theirs.
const at = (s: string) => new Date(s).getTime();

test('the shared cases: day, weekday and stamp in each language (the same the phone apps run)', () => {
  assert.ok(cases.length >= 30);
  for (const c of cases) {
    const loc = langLocale(c.lang);
    const got = c.day ? dayText(at(c.day), c.year, loc) : c.weekday ? weekdayText(at(c.weekday), loc) : stampText(at(c.stamp!), at(c.now!), loc);
    assert.equal(got, c.want, c.name);
  }
});

test('a stamp in a Bot\'s own zone counts that zone\'s days and shows its time', () => {
  const noonUtc = Date.UTC(2026, 11, 18, 12);
  // 23:30 UTC on the 18th is the 19th, 08:30 in Tokyo: another day there.
  assert.equal(stampText(Date.UTC(2026, 11, 18, 23, 30), noonUtc, 'en-GB', 'Asia/Tokyo'), 'Sat 08:30');
  assert.equal(stampText(Date.UTC(2026, 11, 18, 23, 30), noonUtc, 'en-GB', 'UTC'), '23:30');
});

test("a day in another year names its year, this year's does not", () => {
  const now = new Date(2027, 0, 3, 12).getTime();
  const dec = new Date(2026, 11, 20, 9).getTime();
  const jan = new Date(2027, 0, 5, 9).getTime();
  assert.equal(otherYear(dec, now), true);
  assert.equal(otherYear(jan, now), false);
  const opts = { day: 'numeric', month: 'short' } as const;
  assert.equal(dateText(dec, now, opts, 'en-GB'), '20 Dec 2026');
  assert.equal(dateText(jan, now, opts, 'en-GB'), '5 Jan');
  assert.equal(dateText(jan, now, { ...opts, weekday: 'short' }, 'en-GB'), 'Tue 5 Jan');
});

test("the web's English writes as the phones do (en-GB), not the system's en-US", () => {
  assert.equal(langLocale('en'), 'en-GB');
  const now = new Date(2026, 11, 18, 12).getTime();
  assert.equal(dayMonth(new Date(2026, 11, 24, 12).getTime(), now), '24 Dec');
  assert.equal(stampText(new Date(2026, 10, 27, 9).getTime(), now, langLocale('en')), '27 Nov 09:00');
});

test('a stamp counts calendar days of the zone across a clock change', () => {
  // Berlin leaves summer time in the night to 25 Oct 2026: that day has 25 hours, still one day.
  const noon24 = Date.UTC(2026, 9, 24, 10); // 12:00 in Berlin (CEST)
  assert.equal(stampText(Date.UTC(2026, 9, 31, 8), noon24, 'en-GB', 'Europe/Berlin'), '31 Oct 09:00');
  assert.equal(stampText(Date.UTC(2026, 9, 30, 8), noon24, 'en-GB', 'Europe/Berlin'), 'Fri 09:00');
  // West of UTC the evening is already the next day in UTC: the zone's own day counts.
  assert.equal(stampText(Date.UTC(2026, 11, 19, 3), Date.UTC(2026, 11, 18, 20), 'en-GB', 'America/Los_Angeles'), '19:00');
});

test('calendarDays counts local calendar days, also over a day the clocks change', () => {
  const at = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h).getTime();
  assert.equal(calendarDays(at(2026, 11, 28, 0), at(2026, 11, 28, 23)), 0);
  assert.equal(calendarDays(at(2026, 11, 28, 23), at(2026, 11, 29, 1)), 1);
  assert.equal(calendarDays(at(2026, 11, 29, 1), at(2026, 11, 28, 23)), -1);
  assert.equal(calendarDays(at(2026, 11, 31, 12), at(2027, 0, 1, 12)), 1);
  const saved = process.env.TZ;
  try {
    // The 23-hour and the 25-hour day, in Europe and in the US.
    process.env.TZ = 'Europe/Berlin';
    assert.equal(calendarDays(Date.parse('2026-03-28T23:30:00+01:00'), Date.parse('2026-03-30T00:30:00+02:00')), 2);
    assert.equal(calendarDays(Date.parse('2026-10-25T00:30:00+02:00'), Date.parse('2026-10-25T23:30:00+01:00')), 0);
    assert.equal(calendarDays(Date.parse('2026-10-25T00:30:00+02:00'), Date.parse('2026-10-26T00:10:00+01:00')), 1);
    process.env.TZ = 'America/New_York';
    assert.equal(calendarDays(Date.parse('2026-03-07T23:30:00-05:00'), Date.parse('2026-03-09T00:30:00-04:00')), 2);
    assert.equal(calendarDays(Date.parse('2026-11-01T00:30:00-04:00'), Date.parse('2026-11-01T23:30:00-05:00')), 0);
    assert.equal(calendarDays(Date.parse('2026-11-01T00:30:00-04:00'), Date.parse('2026-11-02T00:10:00-05:00')), 1);
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});
