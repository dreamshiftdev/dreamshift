// POST /api/client-error: only the person's own app reports; an agent calling the API (via set) is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Ctx } from './ctx.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-clienterror-route-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { Router } = await import('./routes/router.ts');
const { register } = await import('./routes/errors.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const router = new Router();
register(router);

async function post(ctx: Ctx, body: Record<string, unknown>) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: 'POST',
    url: '/api/client-error',
    headers: { 'content-type': 'application/json' },
  });
  let status = 0;
  let out = '';
  const res = {
    headersSent: false,
    writeHead(s: number) {
      status = s;
      res.headersSent = true;
      return res;
    },
    setHeader() {
      return res;
    },
    end(chunk?: unknown) {
      if (chunk !== undefined) out += String(chunk);
      return res;
    },
  };
  await router.handle(ctx, req as never, res as never, new URL('/api/client-error', 'http://localhost'));
  return { status, body: out ? JSON.parse(out) : undefined };
}

test('POST /api/client-error refuses an agent asking as the person and keeps the app report', async () => {
  const agent = await post({ ...LOCAL_CTX, via: 'task-1' }, { kind: 'error', message: 'Agent wrote this' });
  assert.equal(agent.status, 403, 'an agent may not report a client error');
  const errors = path.join(process.env.TASKDESK_DATA!, 'errors');
  assert.equal(fs.existsSync(errors) ? fs.readdirSync(errors).length : 0, 0, 'nothing was written');

  const app = await post(LOCAL_CTX, { kind: 'error', message: 'App error' });
  assert.equal(app.status, 200);
  assert.deepEqual(app.body, { kept: true });
  const lines = fs.readFileSync(path.join(errors, fs.readdirSync(errors)[0]), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /App error/);
});
