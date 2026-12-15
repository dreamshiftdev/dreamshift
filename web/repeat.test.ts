import assert from "node:assert/strict";
import { test } from "node:test";
import { nextCron } from "../server/cronzone.ts";
import { REPEAT_OFF, cronProblem, cronWords, fromCron, repeatWords, toCron, type Repeat } from "./repeat.ts";

const r = (x: Partial<Repeat>): Repeat => ({ ...REPEAT_OFF, ...x });

test("a choice becomes a cron in local time", () => {
  assert.equal(toCron(REPEAT_OFF), null);
  assert.equal(toCron(r({ kind: "day", time: "09:00" })), "0 9 * * *");
  assert.equal(toCron(r({ kind: "weekday", time: "7:30" })), "30 7 * * 1-5");
  assert.equal(toCron(r({ kind: "week", weekday: 1, time: "18:05" })), "5 18 * * 1");
  assert.equal(toCron(r({ kind: "week", weekday: 0, time: "08:00" })), "0 8 * * 0");
  assert.equal(toCron(r({ kind: "month", date: 15, time: "10:00" })), "0 10 15 * *");
  assert.equal(toCron(r({ kind: "month", date: 31, time: "10:00" })), "0 10 28 * *", "a day every month has");
  assert.equal(toCron(r({ kind: "cron", cron: "  0  6 * * 6 " })), "0 6 * * 6");
  assert.equal(toCron(r({ kind: "day", time: "25:00" })), null);
  assert.equal(toCron(r({ kind: "day", time: "nine" })), null);
});

test("every simple choice survives a round trip through its cron", () => {
  const all: Repeat[] = [
    r({ kind: "day", time: "09:00" }),
    r({ kind: "weekday", time: "07:30" }),
    r({ kind: "week", weekday: 5, time: "16:45" }),
    r({ kind: "month", date: 1, time: "00:00" }),
  ];
  for (const x of all) {
    const back = fromCron(toCron(x)!);
    assert.equal(back.kind, x.kind);
    assert.equal(toCron(back), toCron(x));
  }
  assert.equal(fromCron("0 9 * * 7").weekday, 0, "7 is Sunday too");
  assert.equal(fromCron("*/30 * * * *").kind, "cron");
  assert.equal(fromCron("0 9 * 1 *").kind, "cron");
  assert.equal(fromCron("0 9 31 * *").kind, "cron");
});

test("plain words", () => {
  assert.equal(repeatWords(REPEAT_OFF), "Repeat");
  assert.equal(repeatWords(r({ kind: "weekday", time: "09:00" })), "Every weekday 9:00");
  assert.equal(repeatWords(r({ kind: "day", time: "18:30" })), "Every day 18:30");
  assert.equal(repeatWords(r({ kind: "week", weekday: 1, time: "09:00" })), "Every Monday 9:00");
  assert.equal(repeatWords(r({ kind: "month", date: 1, time: "09:00" })), "Every month on the 1st 9:00");
  assert.equal(repeatWords(r({ kind: "month", date: 2, time: "09:00" })), "Every month on the 2nd 9:00");
  assert.equal(repeatWords(r({ kind: "month", date: 13, time: "09:00" })), "Every month on the 13th 9:00");
  assert.equal(repeatWords(r({ kind: "month", date: 23, time: "09:00" })), "Every month on the 23rd 9:00");
  assert.equal(cronWords("0 9 * * 1-5"), "Every weekday 9:00");
  assert.equal(cronWords("15 * * * *"), "Every hour at :15");
  assert.equal(cronWords("7,27,47 * * * *"), "Custom: 7,27,47 * * * *");
});

test("a custom cron runs at most once an hour and on more than one date", () => {
  assert.equal(cronProblem("0 9 * * 1-5"), null);
  assert.equal(cronProblem("15 * * * *"), null);
  assert.equal(cronProblem("0 9,17 * * *"), null);
  assert.match(cronProblem("*/5 * * * *")!, /once an hour/);
  assert.match(cronProblem("0,30 * * * *")!, /once an hour/);
  assert.match(cronProblem("0 9 * *")!, /5 fields/);
  assert.match(cronProblem("0 9 1 1 *")!, /one date/);
  assert.equal(cronProblem("0 9 1 12 1"), null, "December 1 and every Monday in December");
  assert.match(cronProblem("0 9 * * mon")!, /numbers/);
});

test("a custom cron the server refuses never passes the picker", () => {
  assert.match(cronProblem("0 25 * * *")!, /hours 0-23/);
  assert.match(cronProblem("0 9 0 * *")!, /days of the month 1-31/);
  assert.match(cronProblem("0 9 * 13 *")!, /months 1-12/);
  assert.match(cronProblem("0 9 * * 8")!, /days of the week 0-7/);
  assert.match(cronProblem("0 */0 * * *")!, /steps of 1 or more/);
  assert.match(cronProblem("0 9 * * 5-2")!, /low to high/);
  assert.match(cronProblem("0 9 31 2,4 *")!, /never comes/);
  assert.match(cronProblem("0 9 30 2 */2")!, /never comes/);
  // The same lines, and lines that pass, against the server's own reading of them.
  const lines = ["0 25 * * *", "0 9 0 * *", "0 9 * 13 *", "0 9 * * 8", "0 */0 * * *", "0 9 * * 5-2", "0 9 31 2,4 *", "0 9 30 2 */2", "0 9 29 2,3 *", "0 9 31 * *", "0 9 31 2 1", "0 9 * * 6-7", "0 9 * * 0-7", "0 9 * * 7-1", "0 9 * * 7/2", "0 */6 1-15/2 */3 *", "0 9,17 * * 1-5"];
  for (const line of lines) assert.equal(cronProblem(line) === null, nextCron(line, Date.UTC(2026, 11, 15)) !== null, line);
});
