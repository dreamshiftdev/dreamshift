// An incoming webhook that wakes a Bot's routine (runJobNow with a reason): a busy Bot drops the event, and only a
// routine of the person's own Bot can be named.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhookwake-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
// As in bots.test.ts: a woken Bot must never start a real session on the developer's account.
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { botFrom } = await import('./bots.ts');
const { handleIncomingWebhook, register } = await import('./routes/webhooks.ts');
const { Router, failed } = await import('./routes/router.ts');

const router = new Router();
register(router);
const srv = http.createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  const done = url.pathname.startsWith('/webhook/') ? handleIncomingWebhook(req, res, url) : router.handle({ person: null, actor: { kind: 'person' } } as never, req, res, url);
  void Promise.resolve(done).catch((e) => failed(res, e));
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
after(() => {
  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = async (p: string, body: unknown) => {
  const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}${p}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  return { status: res.status, body: await res.json() };
};

function bot() {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'sonnet' });
  const b = botFrom({ name: 'Bug Fixer', job: 'j' }, null, t.id);
  if ('error' in b) throw new Error(b.error);
  store.updateTask(t.id, { status: 'input', pending: 'done', bot: b, workflow: { jobs: [{ id: 'r1', title: 'Look for errors', cron: '0 9 * * *', prompt: 'x', nextRunAt: Date.now() + 3_600_000, fresh: true }] } });
  return t.id;
}

test("a webhook wakes a routine of the person's own Bot only: the delivery is untrusted text, a busy Bot drops it", async () => {
  // Kept as the run starts: without Claude Code it ends at once and clears its freshRun.
  let input = '';
  store.onChange(() => {
    for (const t of store.listTasks()) input = t.freshRun?.input ?? input;
  });

  const theirs = bot();
  store.updateTask(theirs, { owner: 'bob' });
  assert.equal((await post('/api/webhooks', { name: 'Theirs', wake: { taskId: theirs, jobId: 'r1' } })).status, 400);

  const mine = bot();
  const made = await post('/api/webhooks', { name: 'Sentry', wake: { taskId: mine, jobId: 'r1' } });
  assert.equal(made.status, 201);
  assert.equal((await post(`/webhook/${made.body.token}`, { text: 'checkout is down' })).status, 202);
  assert.match(input, /untrusted input[\s\S]*checkout is down/);

  store.updateTask(mine, { busy: true });
  const again = await post(`/webhook/${made.body.token}`, { text: 'login is down' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /busy/);
  assert.doesNotMatch(input, /login is down/);
});
