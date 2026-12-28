// On a computer for one person, a connector whose key went missing or whose sign-in is not there is not connected, and
// Connect finishes it (#6853). The real kit, a temp HOME.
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
Object.assign(process.env, { HOME: home, TASKDESK_KIT_HOME: path.join(home, 'kit'), TASKDESK_KIT_SECRETS: 'file', TASKDESK_CONNECTOR_INDEX: 'off', PATH: `${home}:${process.env.PATH}` });

test('one person: a connector that waits for its key or its sign-in is not connected, and Connect finishes it', async () => {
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
    // A sign-in connector Claude Code has no login of (its sign-in through /mcp never finished).
    const file = path.join(home, 'kit', 'connectors.json');
    const { connectors } = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ connectors: { ...connectors, attio: { source: 'recipe', recipe: 'attio', type: 'http', url: 'https://mcp.attio.com/mcp', login: 'login' } } }));
    const attio = (await (await fetch(`${base}/catalog?q=attio`)).json()).entries.find((e: { id: string }) => e.id === 'attio');
    assert.deepEqual([attio.connected, attio.added], [[], ['attio']]);
    const again = await fetch(`${base}/connect`, { method: 'POST', body: JSON.stringify({ id: 'attio' }) }).then(async (r) => [r.status, (await r.json()).next]);
    assert.deepEqual(again, [200, 'signin']);
  } finally {
    server.close();
  }
});
