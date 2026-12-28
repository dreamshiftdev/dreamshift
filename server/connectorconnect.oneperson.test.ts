// On a computer for one person, Connect finishes a connector whose key went missing (#6853). The real kit, a temp HOME.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { execFileSync } from 'node:child_process';
import { LOCAL_CTX } from './ctx.ts';

delete process.env.TASKDESK_MODE; // a computer for one person; CI also runs the suite in server mode
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connect-one-'));
fs.writeFileSync(path.join(home, 'claude'), '#!/bin/sh\n', { mode: 0o755 }); // no Claude CLI needed
Object.assign(process.env, { HOME: home, TASKDESK_KIT_SECRETS: 'file', PATH: `${home}:${process.env.PATH}` });

test('one person: a connector that waits for its key is not connected, and Connect finishes it', async () => {
  const { Router } = await import('./routes/router.ts');
  const router = new Router();
  (await import('./routes/connectorcatalog.ts')).register(router);
  const server = http.createServer((req, res) => void router.handle(LOCAL_CTX, req, res, new URL(req.url ?? '/', 'http://localhost'))).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/connectors`;
    const connect = (key: string) => fetch(`${base}/connect`, { method: 'POST', body: JSON.stringify({ id: 'linear', keys: { LINEAR_API_KEY: key } }) }).then(async (r) => [r.status, await r.json()]);
    assert.deepEqual(await connect('lin_api_one'), [200, { name: 'linear', next: 'done' }]);
    execFileSync(process.execPath, [path.resolve('kit/bin/dreamshift'), 'secret', 'rm', 'LINEAR_API_KEY']);
    const row = (await (await fetch(`${base}/catalog?q=linear`)).json()).entries.find((e: { id: string }) => e.id === 'linear');
    assert.deepEqual([row.connected, row.added], [[], ['linear']]);
    assert.deepEqual(await connect('lin_api_two'), [200, { name: 'linear', next: 'done' }]);
  } finally {
    server.close();
  }
});
