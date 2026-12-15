// Repeat a task on a schedule without writing a cron: the New task screen's Repeat chip and the Scheduled page's
// Edit schedule use the same picker. Pure parts here (tested in repeat.test.ts): a choice → a cron (local time), a
// cron → the choice again (to edit it) and → plain words ("Every weekday 9:00"). The server checks every cron again
// (server/addjob.ts checkCron): valid, recurring, and at most once an hour (a job a person sets up has no gate).

export type RepeatKind = "off" | "day" | "weekday" | "week" | "month" | "cron";
export type Repeat = {
  kind: RepeatKind;
  /** "HH:MM", 24 h */
  time: string;
  /** "week": 0 = Sunday … 6 = Saturday */
  weekday: number;
  /** "month": the day of the month, 1-28 (every month has it) */
  date: number;
  /** "cron": the person's own 5-field cron */
  cron: string;
};

export const REPEAT_OFF: Repeat = { kind: "off", time: "09:00", weekday: 1, date: 1, cron: "0 9 * * 1-5" };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const KIND_LABEL: Record<RepeatKind, string> = {
  off: "Off",
  day: "Every day",
  weekday: "Every weekday",
  week: "Every week",
  month: "Every month",
  cron: "Custom (cron)",
};

const hm = (time: string): [number, number] | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? [h, min] : null;
};

/** The cron of a choice, or null (off, a bad time). */
export function toCron(r: Repeat): string | null {
  if (r.kind === "off") return null;
  if (r.kind === "cron") return r.cron.trim().replace(/\s+/g, " ") || null;
  const t = hm(r.time);
  if (!t) return null;
  const [h, m] = t;
  if (r.kind === "day") return `${m} ${h} * * *`;
  if (r.kind === "weekday") return `${m} ${h} * * 1-5`;
  if (r.kind === "week") return `${m} ${h} * * ${Math.min(6, Math.max(0, Math.round(r.weekday)))}`;
  return `${m} ${h} ${Math.min(28, Math.max(1, Math.round(r.date)))} * *`;
}

const two = (n: number) => String(n).padStart(2, "0");

/** A cron back as a choice (for Edit schedule): one of the simple kinds when it is one, else "cron". */
export function fromCron(cron: string): Repeat {
  const c = cron.trim().replace(/\s+/g, " ");
  const f = c.split(" ");
  const base = { ...REPEAT_OFF, cron: c, kind: "cron" as RepeatKind };
  if (f.length !== 5 || !/^\d+$/.test(f[0]) || !/^\d+$/.test(f[1]) || f[3] !== "*") return base;
  const m = Number(f[0]);
  const h = Number(f[1]);
  if (m > 59 || h > 23) return base;
  const time = `${two(h)}:${two(m)}`;
  const [dom, , dow] = [f[2], f[3], f[4]];
  if (dom === "*" && dow === "*") return { ...base, kind: "day", time };
  if (dom === "*" && dow === "1-5") return { ...base, kind: "weekday", time };
  if (dom === "*" && /^[0-7]$/.test(dow)) return { ...base, kind: "week", time, weekday: Number(dow) % 7 };
  if (dow === "*" && /^\d+$/.test(dom) && Number(dom) >= 1 && Number(dom) <= 28) return { ...base, kind: "month", time, date: Number(dom) };
  return base;
}

/** "9:00", "14:30": the time as people say it (24 h, no leading zero). */
const timeWords = (time: string) => {
  const t = hm(time);
  return t ? `${t[0]}:${two(t[1])}` : time;
};


/** A translation (i18n.ts `t`, `useT`): the English text with {vars} filled in by default. */
export type Tr = (key: string, vars?: Record<string, string | number>) => string;
const plain: Tr = (key, vars) => key.replace(/\{(\w+)\}/g, (m, k: string) => (vars && k in vars ? String(vars[k]) : m));

/** A choice in plain words: "Every weekday 9:00", "Every Monday 9:00", "Every month on the 1st 9:00". */
export function repeatWords(r: Repeat, t: Tr = plain): string {
  if (r.kind === "off") return t("Repeat");
  if (r.kind === "cron") return cronWords(r.cron, t);
  const time = timeWords(r.time);
  if (r.kind === "day") return t("Every day {time}", { time });
  if (r.kind === "weekday") return t("Every weekday {time}", { time });
  if (r.kind === "week") return t("Every {day} {time}", { day: t(WEEKDAYS[r.weekday] ?? "week"), time });
  // The ordinal is its own text ("{n}st", "{n}th"), so another language writes it its own way ("1.").
  const n = r.date;
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return t("Every month on the {date} {time}", { date: t(`{n}${suffix}`, { n }), time });
}

/** A cron in plain words: the simple kinds as words, a few common others too, else "Custom: <cron>". */
export function cronWords(cron: string, t: Tr = plain): string {
  const c = cron.trim().replace(/\s+/g, " ");
  const r = fromCron(c);
  if (r.kind !== "cron") return repeatWords(r, t);
  const f = c.split(" ");
  if (f.length === 5 && /^\d+$/.test(f[0]) && f.slice(1).every((x) => x === "*")) return t("Every hour at :{min}", { min: two(Number(f[0])) });
  return t("Custom: {cron}", { cron: c });
}

/** A fixed month and date match just that date unless weekdays also match independently. */
export function isOneDateCron(cron: string): boolean {
  const f = cron.trim().split(/\s+/);
  return f.length === 5 && /^\d+$/.test(f[2]) && /^\d+$/.test(f[3]) && f[4] === "*";
}

/**
 * The numbers one cron field names, read the way server/cronzone.ts reads it (comma parts of `*`, `n`, `a-b`, each with
 * an optional `/step`). "form": a step below 1 or a range that runs backwards; "range": a number outside min-max.
 * `open`: where `*` and "1/2" stop; `sunday7`: the day of week, where 7 is Sunday too.
 */
function cronField(field: string, min: number, max: number, open = max, sunday7 = false): number[] | "range" | "form" {
  const out: number[] = [];
  for (const part of field.split(",")) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return "form";
    const step = m[2] ? Number(m[2]) : 1;
    let lo = min;
    let hi = open;
    if (m[1] !== "*") {
      const [a, b] = m[1].split("-").map(Number);
      lo = a;
      hi = b ?? (m[2] ? open : a);
      if (sunday7 && lo === 7 && hi < 7) lo = 0;
    }
    if (step < 1 || lo > hi) return "form";
    if (lo < min || hi > max) return "range";
    for (let v = lo; v <= hi; v += step) out.push(v);
  }
  return out;
}

/**
 * A quick check of a custom cron before the server sees it: 5 fields, a single minute (so it runs at most once an
 * hour; a person's job has no gate), each field in its range the way server/cronzone.ts reads it, and a day that
 * comes. Null when fine, else what is wrong in plain words.
 */
export function cronProblem(cron: string): string | null {
  const f = cron.trim().split(/\s+/).filter(Boolean);
  if (f.length !== 5) return "Use 5 fields: minute hour day-of-month month day-of-week.";
  if (!f.every((x) => /^[\d*,/-]+$/.test(x))) return "Use only numbers, *, commas, - and /.";
  if (!/^\d+$/.test(f[0]) || Number(f[0]) > 59) return "Give one minute (0-59): a task repeats at most once an hour.";
  const fields = [
    { v: cronField(f[1], 0, 23), range: "Use hours 0-23." },
    { v: cronField(f[2], 1, 31), range: "Use days of the month 1-31." },
    { v: cronField(f[3], 1, 12), range: "Use months 1-12." },
    { v: cronField(f[4], 0, 7, 6, true), range: "Use days of the week 0-7 (0 and 7 are Sunday)." },
  ];
  for (const { v } of fields) if (v === "form") return "Use steps of 1 or more and ranges that run low to high.";
  for (const { v, range } of fields) if (v === "range") return range;
  if (isOneDateCron(cron)) return "This runs on one date only. Set a reminder instead.";
  // With the day of week a star field, the day of the month must come in a month picked (31 February never does).
  const [days, months] = [fields[1].v as number[], fields[2].v as number[]];
  if (f[4].startsWith("*") && !months.some((mo) => days.some((d) => d <= new Date(Date.UTC(2024, mo, 0)).getUTCDate()))) return "This day never comes in the months picked.";
  return null;
}
