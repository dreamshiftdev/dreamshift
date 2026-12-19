import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { homeData } from './datahome.ts';
import { queueSiteReport } from './sitereport.ts';
import { until } from './testuntil.ts';

test('the site reports file is in the home folder, also where HOME is not set (Windows)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sitehome-'));
  let hits = 0;
  const srv = http.createServer((_req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  // os.homedir() reads USERPROFILE on Windows, where HOME is normally not set, and HOME everywhere else
  if (process.platform === 'win32') {
    delete process.env.HOME;
    process.env.USERPROFILE = home;
  } else {
    process.env.HOME = home;
  }
  try {
    const env = { TASKDESK_SITE_REPORT_URL: `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1/report` };
    assert.equal(queueSiteReport({ site: 'home.example', how: 'denied', exit: 'server' }, env), true);
    await until('site report flushed', () => hits === 1 && JSON.parse(fs.readFileSync(path.join(homeData(home), 'site-reports.json'), 'utf8')).queue.length === 0);
  } finally {
    srv.close();
    for (const [k, v] of Object.entries(was)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
});
