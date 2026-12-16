// Removing a home IP (homeip.ts removeUpstream, routes/browser.ts): the local proxy stops serving the old exit at
// once, so no site still goes through the removed upstream.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type net from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-homeip-remove-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_BROWSER = 'off';
delete process.env.TASKDESK_BROWSER_EXITS;
delete process.env.TASKDESK_BROWSER_PROXY;
delete process.env.TASKDESK_BROWSER_PROXY_ROUTES;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { saveUpstream, removeUpstream } = await import('./homeip.ts');
const { applyBrowserNetwork } = await import('./browser.ts');
const { localProxyPort } = await import('./browsernet.ts');

const viaUpstream = (port: number, site: string) =>
  new Promise<string>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'GET', path: `http://${site}/`, headers: { host: site } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve(`${res.statusCode ?? 0} ${body}`));
    });
    r.on('error', reject);
    r.end();
  });

test('removing the home IP stops the old proxy exit and closes its open connections', async () => {
  let hits = 0;
  const upstream = http.createServer((_req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'text/plain' }).end('via-upstream');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as net.AddressInfo).port;
  try {
    saveUpstream(`http://ann:secret@127.0.0.1:${upPort}`, 'ann');
    assert.equal(await applyBrowserNetwork(), true);
    const port = localProxyPort();
    assert.ok(port, 'the local proxy runs with the home IP');
    assert.equal(await viaUpstream(port, 'facebook.com'), '200 via-upstream');
    assert.equal(hits, 1);

    removeUpstream();
    assert.equal(await applyBrowserNetwork(), false, 'no exits remain');
    assert.equal(localProxyPort(), null);
    await assert.rejects(viaUpstream(port, 'facebook.com'), (e: NodeJS.ErrnoException) => e.code === 'ECONNREFUSED');
    assert.equal(hits, 1, 'the removed upstream gets nothing more');
  } finally {
    removeUpstream();
    await applyBrowserNetwork().catch(() => false);
    await new Promise<void>((r) => upstream.close(() => r()));
  }
});
