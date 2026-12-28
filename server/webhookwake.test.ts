// An incoming webhook that wakes a Bot's routine (runJobNow with a reason, wakeRoutineFromWebhook): the gate still
// decides, a busy Bot drops the event, and only the person's own Bots can be woken.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhookwake-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
// As in bots.test.ts: a woken Bot must never start a real session on the developer's account.
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { botFrom } = await import('./bots.ts');
const webhooks = await import('./webhooks.ts');
const { handleIncomingWebhook, register } = await import('./routes/webhooks.ts');
const { Router, failed } = await import('./routes/router.ts');

const srv = http.createServer((req, res) => void handleIncomingWebhook(req, res, new URL(req.url!, 'http://x')).catch((e) => failed(res, e)));
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
after(() => {
  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// What each run started with, kept as it starts: without Claude Code the run ends at once and clears its freshRun.
const inputs = new Map<string, string>();
store.onChange(() => {
  for (const t of store.listTasks()) if (t.freshRun?.input) inputs.set(t.id, t.freshRun.input);
});

function bot(job: Record<string, unknown> = {}) {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'sonnet' });
  const b = botFrom({ name: 'Bug Fixer', job: 'j' }, null, t.id);
  if ('error' in b) throw new Error(b.error);
  store.updateTask(t.id, { status: 'input', pending: 'done', bot: b, workflow: { jobs: [{ id: 'r1', title: 'Look for errors', cron: '0 9 * * *', prompt: 'x', nextRunAt: Date.now() + 3_600_000, fresh: true, ...job }] } });
  const { token } = webhooks.createWebhook(null, { name: `Sentry ${t.id}`, wake: { taskId: t.id, jobId: 'r1' } });
  const post = async () => {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/webhook/${token}`, { method: 'POST', body: JSON.stringify({ text: 'checkout is down' }), headers: { 'content-type': 'application/json' } });
    return { status: res.status, body: (await res.json()) as { error?: string } };
  };
  return { id: t.id, post, job: () => store.getTask(t.id)!.workflow!.jobs[0], input: () => inputs.get(t.id) ?? '' };
}

test('no gate: the routine starts at once with the delivery as untrusted text; a busy Bot drops the next one', async () => {
  const b = bot();
  const next = b.job().nextRunAt;
  assert.equal((await b.post()).status, 202);
  assert.match(b.input(), /untrusted input[\s\S]*checkout is down/);
  assert.doesNotMatch(b.input(), /Run now/);
  assert.equal(b.job().nextRunAt, next, 'the schedule stays');
  store.updateTask(b.id, { busy: true });
  const again = await b.post();
  assert.equal(again.status, 409);
  assert.match(again.body.error ?? '', /busy/);
});

test('a gate is asked first: yes starts the run with its output and the delivery, no starts nothing', async () => {
  const yes = bot({ gate: 'echo 3 new errors' });
  assert.equal((await yes.post()).status, 202);
  await until('the gated run', () => yes.input(), 10_000);
  assert.match(yes.input(), /3 new errors[\s\S]*checkout is down/);

  const no = bot({ gate: 'exit 1' });
  assert.equal((await no.post()).status, 202);
  await until('the gate to say no', () => no.job().skips === 1, 10_000);
  assert.equal(no.input(), '');
});

test('a paused routine, a Bot that changed its owner and a deleted routine are never woken', async () => {
  const paused = bot({ paused: 1 });
  assert.equal((await paused.post()).status, 409);
  assert.equal(paused.input(), '');

  const moved = bot();
  store.updateTask(moved.id, { owner: 'bob' });
  assert.equal((await moved.post()).status, 410);
  assert.equal(moved.input(), '');

  const gone = bot();
  store.updateTask(gone.id, { workflow: { jobs: [] } });
  assert.equal((await gone.post()).status, 410);
});

test('Settings: only a routine of an own Bot can be picked, and such a webhook takes no folder and no replies', async () => {
  const router = new Router();
  register(router);
  const api = http.createServer((req, res) => void router.handle({ person: null, actor: { kind: 'person' } } as never, req, res, new URL(req.url!, 'http://x')).catch((e) => failed(res, e)));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${(api.address() as AddressInfo).port}/api/webhooks${p}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' } });
    return { status: res.status, body: await res.json() };
  };
  try {
    const mine = { taskId: bot().id, jobId: 'r1' };
    const theirs = { taskId: bot().id, jobId: 'r1' };
    store.updateTask(theirs.taskId, { owner: 'bob' });
    const routines = (await call('GET', '')).body.routines;
    assert.deepEqual(routines.find((r: typeof mine) => r.taskId === mine.taskId), { ...mine, bot: 'Bug Fixer', routine: 'Look for errors' });
    assert.ok(!routines.some((r: typeof mine) => r.taskId === theirs.taskId));
    for (const bad of [{ wake: theirs }, { wake: { ...mine, jobId: 'nope' } }, { wake: 'x' }, { wake: mine, cwd: dir }, { wake: mine, allowReply: true }]) {
      assert.equal((await call('POST', '', { name: 'Bad', ...bad })).status, 400, JSON.stringify(bad));
    }
    const made = await call('POST', '', { name: 'Good', wake: mine });
    assert.equal(made.status, 201);
    assert.deepEqual(made.body.webhook.wake, mine);
    assert.equal((await call('PATCH', `/${made.body.webhook.id}`, { allowReply: true })).status, 400);
  } finally {
    api.close();
  }
});
