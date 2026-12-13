// The Repeat picker and the scheduler accept the same five cron fields. Only the scheduler checks
// whether the resulting dates exist and how far apart the next runs are.
export function parseCronFields(f: string[]) {
  if (f.length !== 5) return null;
  // `max`: the highest number the field may name; `open`: where `*` and a step without an end ("1/2") stop;
  // `sunday7`: the day of week, where 7 is Sunday too (see `dow` below).
  const parse = (field: string, min: number, max: number, open = max, sunday7 = false): Set<number> | null => {
    const out = new Set<number>();
    for (const part of field.split(',')) {
      const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!m) return null;
      const step = m[2] ? Number(m[2]) : 1;
      let lo = min;
      let hi = open;
      if (m[1] !== '*') {
        const [a, b] = m[1].split('-').map(Number);
        lo = a;
        hi = b ?? (m[2] ? open : a);
        // Sunday as 7 at the start of a part that runs below it ("7-1", "7/2") is 0, as it always was here.
        if (sunday7 && lo === 7 && hi < 7) lo = 0;
      }
      if (step < 1 || lo < min || hi > max || lo > hi) return null;
      for (let v = lo; v <= hi; v += step) out.add(v);
    }
    return out;
  };
  const min = parse(f[0], 0, 59);
  const hour = parse(f[1], 0, 23);
  const dom = parse(f[2], 1, 31);
  const mon = parse(f[3], 1, 12);
  // Day of week: 0 and 7 are both Sunday (crontab(5)). Numbers go up to 7, so a range may end on Sunday ("6-7" the
  // weekend, "0-7" every day); `*` and a step without an end still stop at Saturday. Then 7 counts as 0.
  const dow7 = parse(f[4], 0, 7, 6, true);
  const dow = dow7 && new Set([...dow7].map((v) => v % 7));
  if (!min || !hour || !dom || !mon || !dow) return null;
  const domAny = f[2] === '*';
  const dowAny = f[4] === '*';
  return { min, hour, dom, mon, dow, domAny, dowAny };
}
