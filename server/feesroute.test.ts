// The paid total and the daily breakdown must agree, even if nobody used a model that day.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Ctx } from './ctx.ts';
import type { UsageSummary } from './usagelog.ts';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-feesroute-'));
process.env.TASKDESK_DATA = data;
process.on('exit', () => fs.rmSync(data, { recursive: true, force: true }));

const { Router } = await import('./routes/router.ts');
const { register } = await import('./routes/usage.ts');
const { resetPlanPrices, refreshPlanPrices, savePick } = await import('./fees.ts');
const router = new Router();
register(router);

async function usage(query: string): Promise<UsageSummary> {
  const url = new URL(`http://localhost/api/usage?${query}`);
  let status = 0;
  let body = '';
  const res = {
    writeHead(code: number) { status = code; },
    end(value: string) { body = value; },
  } as unknown as http.ServerResponse;
  await router.handle({ person: null } as Ctx, { method: 'GET', url: url.pathname + url.search } as http.IncomingMessage, res, url);
  assert.equal(status, 200);
  return JSON.parse(body) as UsageSummary;
}

test('usage includes subscription fees on idle days and reconciles to Actually paid', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T12:00:00Z') });
  resetPlanPrices(data);
  assert.equal(await refreshPlanPrices(async () => new Response('<span data-plan="pro_monthly">$20</span>')), true);
  savePick(data, 'claude', 'pro', 'test');

  // Only December 2 has usage. The fee still applies on December 1 and 3.
  const time = Date.parse('2026-12-02T09:00:00Z');
  fs.writeFileSync(path.join(data, 'usage', '2026-12-02.jsonl'), JSON.stringify({
    t: time, k: 'task', m: 'claude-opus-5-5', v: 'anthropic', i: 1_000_000, o: 0, cr: 0, cw: 0,
  }) + '\n');

  const month = await usage('month=2026-12');
  assert.deepEqual(month.daily.map(d => d.day), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(month.daily[0].cost, 0);
  assert.ok(month.daily[0].paid > 0);
  assert.ok(month.daily[1].paid > month.daily[0].paid);
  assert.equal(month.daily[0].paid, month.daily[2].paid);
  assert.ok(Math.abs(month.daily.reduce((sum, d) => sum + d.paid, 0) - month.total.paid) < 1e-9);

  const rolling = await usage('days=2');
  assert.deepEqual(rolling.daily.map(d => d.day), month.daily.map(d => d.day));
  assert.ok(Math.abs(rolling.daily[0].paid - month.daily[0].paid / 2) < 1e-9);
  assert.equal(rolling.daily[0].paid, rolling.daily[2].paid);
  assert.ok(Math.abs(rolling.daily.reduce((sum, d) => sum + d.paid, 0) - rolling.total.paid) < 1e-9);
});
