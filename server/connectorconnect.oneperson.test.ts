// GET/POST /api/connectors/* on a computer for one person (no people.json), against the real kit in a temp HOME:
// a connector that waits for its key is finished by Connect, not refused as connected already.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LOCAL_CTX } from './ctx.ts';

// A computer for one person runs this checkout's kit; CI also runs the suite in server mode.
delete process.env.TASKDESK_MODE;

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connect-one-'));
let server: http.Server;
let base = '';
before(async () => {
  process.env.HOME = home;
  process.env.TASKDESK_KIT_SECRETS = 'file';
  // A stand-in `claude` that keeps `mcp add-json` in ~/.claude.json, so the test needs no Claude CLI.
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\nconst fs=require('fs'),f=process.env.HOME+'/.claude.json',a=process.argv.slice(2);const j=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};j.mcpServers??={};if(a[1]==='add-json')j.mcpServers[a[2]]=JSON.parse(a[3]);fs.writeFileSync(f,JSON.stringify(j))\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const { ConnectorIndex, setConnectorIndex } = await import('./connectorindex.ts');
  const file = path.join(home, 'connector-index.json');
  fs.writeFileSync(file, JSON.stringify({ v: 2, fullAt: '2026-12-01T00:00:00.000Z', startedAt: '2026-12-01T00:00:00.000Z', entries: [] }));
  setConnectorIndex(new ConnectorIndex({ file, network: false }));
  const { Router } = await import('./routes/router.ts');
  const router = new Router();
  (await import('./routes/connectorcatalog.ts')).register(router);
  // A computer for one person: the person's own request carries no person.
  server = http.createServer((req, res) => void router.handle(LOCAL_CTX, req, res, new URL(req.url ?? '/', 'http://localhost')));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());
const connect = async (body: unknown) => {
  const r = await fetch(`${base}/api/connectors/connect`, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};

test('one person: Connect finishes a connector that waits for its key', async () => {
  assert.deepEqual((await connect({ id: 'linear', keys: { LINEAR_API_KEY: 'lin_api_one' } })).json, { name: 'linear', next: 'done' });
  execFileSync(process.execPath, [path.resolve('kit/bin/dreamshift'), 'secret', 'rm', 'LINEAR_API_KEY'], { env: process.env, cwd: home });
  const again = await connect({ id: 'linear', keys: { LINEAR_API_KEY: 'lin_api_two' } });
  assert.equal(again.status, 200);
  assert.deepEqual(again.json, { name: 'linear', next: 'done' });
});
