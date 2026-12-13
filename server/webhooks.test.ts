import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhooks-'));
process.env.TASKDESK_DATA = tmpDir;

const webhooks = await import('./webhooks.ts');
const routes = await import('./routes/webhooks.ts');
const { Router } = await import('./routes/router.ts');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(tmpDir, 'webhooks.json'), { force: true });
  webhooks.resetWebhookRateLimits();
});

async function withServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

describe('webhooks store & security', () => {
  test('off by default when no webhooks exist', () => {
    assert.equal(webhooks.hasAnyWebhooks(), false);
    assert.deepEqual(webhooks.listWebhooks(null), []);
    assert.equal(webhooks.verifyWebhookToken('tdwh_' + 'a'.repeat(43)), null);
  });

  test('token is shown once, stored only as SHA-256 hash (0600), and verified in constant time', () => {
    const { webhook, token } = webhooks.createWebhook(null, { name: 'GitHub CI', cwd: '/tmp' }, 1000);
    assert.match(token, /^tdwh_[A-Za-z0-9_-]{32,}$/);
    assert.equal(webhook.name, 'GitHub CI');
    assert.equal(webhook.cwd, '/tmp');
    assert.equal(webhook.useCount, 0);
    assert.equal('tokenHash' in webhook, false);

    // Raw token must never appear on disk.
    const file = path.join(tmpDir, 'webhooks.json');
    const rawDisk = fs.readFileSync(file, 'utf8');
    assert.equal(rawDisk.includes(token), false);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }

    // List returns metadata only.
    const listed = webhooks.listWebhooks(null);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, webhook.id);
    assert.equal('tokenHash' in listed[0], false);

    // Verify succeeds for exact token, fails for altered token.
    const matched = webhooks.verifyWebhookToken(token);
    assert(matched);
    assert.equal(matched.id, webhook.id);
    const flipped = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    assert.equal(webhooks.verifyWebhookToken(flipped), null);
  });

  test('per-person isolation and revocation', () => {
    const a = webhooks.createWebhook('alice', { name: 'Alice CI' });
    const b = webhooks.createWebhook('bob', { name: 'Bob Alerts' });

    assert.deepEqual(webhooks.listWebhooks('alice').map((w) => w.id), [a.webhook.id]);
    assert.deepEqual(webhooks.listWebhooks('bob').map((w) => w.id), [b.webhook.id]);

    // Bob cannot revoke Alice's webhook.
    assert.equal(webhooks.revokeWebhook('bob', a.webhook.id), false);
    assert(webhooks.verifyWebhookToken(a.token));

    // Alice revokes her own webhook; token stops working immediately.
    assert.equal(webhooks.revokeWebhook('alice', a.webhook.id), true);
    assert.equal(webhooks.verifyWebhookToken(a.token), null);
    assert(webhooks.verifyWebhookToken(b.token));
  });

  test('enforces max webhooks per person', () => {
    for (let i = 0; i < webhooks.WEBHOOK_MAX_PER_PERSON; i++) {
      webhooks.createWebhook('alice', { name: `Hook ${i}` });
    }
    assert.throws(() => webhooks.createWebhook('alice', { name: 'One too many' }), /At most/);
  });

  test('per-token sliding-window rate limiter', () => {
    const t0 = 10_000;
    for (let i = 0; i < webhooks.WEBHOOK_RATE_LIMIT; i++) {
      assert.deepEqual(webhooks.checkWebhookRateLimit('w1', t0 + i * 100), { ok: true });
    }
    const blocked = webhooks.checkWebhookRateLimit('w1', t0 + 2000);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert(blocked.retryAfterSeconds >= 1);

    // Other tokens have independent buckets.
    assert.deepEqual(webhooks.checkWebhookRateLimit('w2', t0 + 2000), { ok: true });

    // Recovers after window elapses.
    assert.deepEqual(webhooks.checkWebhookRateLimit('w1', t0 + webhooks.WEBHOOK_RATE_WINDOW_MS + 1), { ok: true });
  });
});

describe('payload parsing & untrusted framing', () => {
  test('parses JSON and text/plain payloads', () => {
    const ok = webhooks.parseWebhookPayload(
      JSON.stringify({ title: 'CI failed', text: 'Build #42 failed', folder: '~/repo', source: 'github-actions' }),
      'application/json; charset=utf-8',
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.payload.title, 'CI failed');
      assert.equal(ok.payload.text, 'Build #42 failed');
      assert.equal(ok.payload.cwd, '~/repo');
      assert.equal(ok.payload.source, 'github-actions');
    }

    const plain = webhooks.parseWebhookPayload('Sentry error in prod', 'text/plain');
    assert.equal(plain.ok, true);
    if (plain.ok) assert.equal(plain.payload.text, 'Sentry error in prod');
  });

  test('rejects invalid or missing text payloads', () => {
    assert.equal(webhooks.parseWebhookPayload('', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('not json', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('[]', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('{"title":"only title"}', 'application/json').ok, false);
    assert.equal(webhooks.parseWebhookPayload('{"text":"ok"}', 'application/xml').ok, false);
  });

  test('takes GitHub, Sentry and Linear deliveries as they are sent', () => {
    const gh = webhooks.webhookEvent({ 'x-github-event': 'workflow_run', 'x-github-delivery': '72d3162e-cc78-11e3-81ab-4c9367dc0958' });
    assert.deepEqual(gh, { sender: 'GitHub', event: 'workflow_run', delivery: '72d3162e-cc78-11e3-81ab-4c9367dc0958' });
    assert.equal(webhooks.webhookEvent({ 'content-type': 'application/json' }), null);

    const run = { action: 'completed', workflow_run: { name: 'CI', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/1', jobs_url: 'https://api.github.com/x' } };
    const json = webhooks.parseWebhookPayload(JSON.stringify(run), 'application/json', gh);
    assert.equal(json.ok, true);
    if (json.ok) {
      assert.equal(json.payload.title, 'GitHub workflow_run completed: CI');
      assert.equal(json.payload.source, 'GitHub');
      assert.match(json.payload.text, /"conclusion": "failure"/);
      assert.match(json.payload.text, /actions\/runs\/1/);
      assert.doesNotMatch(json.payload.text, /api\.github\.com/);
    }
    // GitHub's default content type: the same JSON in the form field `payload`.
    const form = webhooks.parseWebhookPayload(`payload=${encodeURIComponent(JSON.stringify(run))}`, 'application/x-www-form-urlencoded', gh);
    assert.equal(form.ok && form.payload.title, 'GitHub workflow_run completed: CI');
    // A form post without a sender's header is still refused.
    assert.equal(webhooks.parseWebhookPayload('payload=%7B%7D', 'application/x-www-form-urlencoded').ok, false);

    const sentry = webhooks.parseWebhookPayload(JSON.stringify({ action: 'created', data: { issue: { title: 'TypeError: x is undefined' } } }), 'application/json', { sender: 'Sentry', event: 'issue' });
    assert.equal(sentry.ok && sentry.payload.title, 'Sentry issue created: TypeError: x is undefined');
    const linear = webhooks.parseWebhookPayload(JSON.stringify({ action: 'update', data: { title: 'Fix login' } }), 'application/json', { sender: 'Linear', event: 'Issue' });
    assert.equal(linear.ok && linear.payload.title, 'Linear Issue update: Fix login');

    // A huge payload is cut, not refused; a delivery that does send `text` is read as before.
    const big = webhooks.parseWebhookPayload(JSON.stringify({ commits: 'x'.repeat(40_000) }), 'application/json', gh);
    assert.ok(big.ok && big.payload.text.length <= webhooks.WEBHOOK_MAX_TEXT && big.payload.text.endsWith('(cut: the payload was longer)'));
    const own = webhooks.parseWebhookPayload('{"text":"my own text"}', 'application/json', gh);
    assert.equal(own.ok && own.payload.text, 'my own text');
  });

  test('frames webhook text as untrusted input with origin', () => {
    const prompt = webhooks.formatWebhookPrompt('Sentry', {
      title: 'TypeError in checkout',
      text: 'Cannot read property id of undefined',
      source: 'prod-web',
    });
    assert.match(prompt, /\[Incoming webhook: Sentry · prod-web\]/);
    assert.match(prompt, /untrusted input/i);
    assert.match(prompt, /Title: TypeError in checkout/);
    assert.match(prompt, /Cannot read property id of undefined/);

    const note = webhooks.webhookTaskNote('Sentry', 'prod-web');
    assert.match(note, /incoming webhook "Sentry" \(prod-web\)/);
    assert.match(note, /untrusted input/i);
  });
});

describe('HTTP trigger & management routes', () => {
  test('POST /webhook/<token> starts a task, Bearer replies to an existing task, enforces limits & guards', async () => {
    const started: Array<{ title?: string; prompt: string; cwd?: string; note: string; webhookName: string }> = [];
    const replied: Array<{ taskId: string; prompt: string; webhookName: string }> = [];

    const { webhook, token } = webhooks.createWebhook(null, { name: 'CI Hook', cwd: tmpDir });

    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void routes.handleIncomingWebhook(req, res, url, {
          startTask: async (_ctx, opts) => {
            started.push(opts);
            return { status: 201, body: { ok: true, taskId: 'task-new-1', created: true } };
          },
          replyTask: (_ctx, taskId, opts) => {
            replied.push({ taskId, ...opts });
            return { status: 200, body: { ok: true, taskId, created: false } };
          },
        });
      },
      async (baseUrl) => {
        // GET -> 405
        const r405 = await fetch(`${baseUrl}/webhook/${token}`);
        assert.equal(r405.status, 405);
        assert.equal(r405.headers.get('allow'), 'POST');

        // Bad token -> 404
        const r404 = await fetch(`${baseUrl}/webhook/tdwh_${'x'.repeat(43)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: 'hello' }),
        });
        assert.equal(r404.status, 404);

        // Start a new task
        const rCreate = await fetch(`${baseUrl}/webhook/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Build failed', text: 'Tests red on main', source: 'ci' }),
        });
        assert.equal(rCreate.status, 201);
        assert.deepEqual(await rCreate.json(), { ok: true, taskId: 'task-new-1', created: true });
        assert.equal(started.length, 1);
        assert.equal(started[0].title, 'Build failed');
        assert.equal(started[0].cwd, tmpDir);
        assert.match(started[0].prompt, /untrusted input/i);
        assert.match(started[0].note, /CI Hook/);

        // Reply to an existing task is refused when allowReply is off (the default)
        const rReplyDenied = await fetch(`${baseUrl}/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ taskId: 'task-existing-9', text: 'New logs attached' }),
        });
        assert.equal(rReplyDenied.status, 403);
        assert.equal(replied.length, 0);

        // Once allowReply is enabled for this webhook, replying succeeds
        assert(webhooks.updateWebhook(null, webhook.id, { allowReply: true })?.allowReply === true);
        const rReply = await fetch(`${baseUrl}/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ taskId: 'task-existing-9', text: 'New logs attached' }),
        });
        assert.equal(rReply.status, 200);
        assert.deepEqual(await rReply.json(), { ok: true, taskId: 'task-existing-9', created: false });
        assert.equal(replied.length, 1);
        assert.equal(replied[0].taskId, 'task-existing-9');
        assert.match(replied[0].prompt, /New logs attached/);

        // Usage counter incremented twice
        const updated = webhooks.listWebhooks(null).find((w) => w.id === webhook.id);
        assert.equal(updated?.useCount, 2);

        // Oversized payload -> 413
        const big = JSON.stringify({ text: 'a'.repeat(webhooks.WEBHOOK_BODY_LIMIT + 100) });
        const r413 = await fetch(`${baseUrl}/webhook/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: big,
        });
        assert.equal(r413.status, 413);

        // Exhaust remaining rate limit -> 429 with Retry-After
        let got429 = false;
        for (let i = 0; i < webhooks.WEBHOOK_RATE_LIMIT + 2; i++) {
          const r = await fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: `ping ${i}` }),
          });
          if (r.status === 429) {
            got429 = true;
            assert(Number(r.headers.get('retry-after')) >= 1);
            break;
          }
        }
        assert.equal(got429, true);
      },
    );
  });

  test('GitHub: a ping starts nothing, a redelivery gets the first answer instead of a second task', async () => {
    const started: string[] = [];
    const { token } = webhooks.createWebhook(null, { name: 'GitHub' });
    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void routes.handleIncomingWebhook(req, res, url, {
          startTask: async (_ctx, opts) => {
            started.push(opts.title ?? '');
            return { status: 201, body: { ok: true, taskId: `task-${started.length}`, created: true } };
          },
        });
      },
      async (baseUrl) => {
        const send = (event: string, delivery: string, body: unknown) =>
          fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery },
            body: JSON.stringify(body),
          });

        const ping = await send('ping', 'd0000000-0000-0000-0000-000000000001', { zen: 'Keep it logically awesome.' });
        assert.equal(ping.status, 200);
        assert.equal(started.length, 0);

        const issue = { action: 'opened', issue: { title: 'Login fails on Safari' } };
        const first = await send('issues', 'd0000000-0000-0000-0000-000000000002', issue);
        assert.equal(first.status, 201);
        assert.equal((await first.json()).taskId, 'task-1');
        const again = await send('issues', 'd0000000-0000-0000-0000-000000000002', issue);
        assert.equal(again.status, 201);
        assert.equal(again.headers.get('idempotent-replay'), 'true');
        assert.equal((await again.json()).taskId, 'task-1');
        assert.deepEqual(started, ['GitHub issues opened: Login fails on Safari']);

        const next = await send('issues', 'd0000000-0000-0000-0000-000000000003', issue);
        assert.equal((await next.json()).taskId, 'task-2');
        assert.equal(started.length, 2);
      },
    );
  });

  test('management API blocks agents from creating or revoking webhooks and allows the person', async () => {
    const router = new Router();
    routes.register(router);

    let currentCtx: import('./ctx.ts').Ctx = { person: null, actor: { kind: 'system' } };

    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void router.handle(currentCtx, req, res, url);
      },
      async (baseUrl) => {
        // Agent cannot list, create, change, or revoke
        currentCtx = { person: 'alice', actor: { kind: 'agent', taskId: 'task-1', person: 'alice' } };
        const rAgentList = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rAgentList.status, 403);

        // Agent cannot create
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentListVia = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rAgentListVia.status, 403);
        const rAgentCreate = await fetch(`${baseUrl}/api/webhooks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Sneaky' }),
        });
        assert.equal(rAgentCreate.status, 403);

        // Person creates
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rCreate = await fetch(`${baseUrl}/api/webhooks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Sentry', cwd: tmpDir }),
        });
        assert.equal(rCreate.status, 201);
        const body = (await rCreate.json()) as { webhook: { id: string; name: string }; token: string; url: string };
        assert.equal(body.webhook.name, 'Sentry');
        assert(body.url.endsWith(`/webhook/${body.token}`));

        // GET lists it without token
        const rList = await fetch(`${baseUrl}/api/webhooks`);
        assert.equal(rList.status, 200);
        const listBody = (await rList.json()) as { webhooks: Array<Record<string, unknown>> };
        assert.equal(listBody.webhooks.length, 1);
        assert.equal('token' in listBody.webhooks[0], false);
        assert.equal('tokenHash' in listBody.webhooks[0], false);

        // Agent cannot toggle allowReply
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentPatch = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rAgentPatch.status, 403);

        // Person toggles allowReply
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rPatch = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rPatch.status, 200);
        const patchBody = (await rPatch.json()) as { webhook: { allowReply: boolean } };
        assert.equal(patchBody.webhook.allowReply, true);

        // Agent cannot revoke
        currentCtx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
        const rAgentDel = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, { method: 'DELETE' });
        assert.equal(rAgentDel.status, 403);

        // Person revokes
        currentCtx = { person: null, actor: { kind: 'system' } };
        const rDel = await fetch(`${baseUrl}/api/webhooks/${body.webhook.id}`, { method: 'DELETE' });
        assert.equal(rDel.status, 200);

        // Malformed percent-encoding in :id returns 400 instead of throwing URIError
        const rBadPatch = await fetch(`${baseUrl}/api/webhooks/%E0%A4%A`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ allowReply: true }),
        });
        assert.equal(rBadPatch.status, 400);
        const rBadDel = await fetch(`${baseUrl}/api/webhooks/%ZZ`, { method: 'DELETE' });
        assert.equal(rBadDel.status, 400);
      },
    );
  });

  test('corrupt or non-array webhooks.json refuses writes without wiping the file and returns 500/503 over HTTP', async () => {
    const file = path.join(tmpDir, 'webhooks.json');
    for (const bad of ['[{"id":"truncated"', '{"not":"an array"}']) {
      fs.writeFileSync(file, bad, 'utf8');

      assert.throws(() => webhooks.listWebhooks(null), webhooks.WebhookStoreError);
      assert.throws(() => webhooks.createWebhook(null, { name: 'New Hook' }), webhooks.WebhookStoreError);
      assert.throws(() => webhooks.updateWebhook(null, 'id1', { allowReply: true }), webhooks.WebhookStoreError);
      assert.throws(() => webhooks.revokeWebhook(null, 'id1'), webhooks.WebhookStoreError);
      // Original file on disk must remain untouched (never wiped to [newHook] or [])
      assert.equal(fs.readFileSync(file, 'utf8'), bad);
    }

    const router = new Router();
    routes.register(router);
    const ctx: import('./ctx.ts').Ctx = { person: null, actor: { kind: 'system' } };
    const origError = console.error;
    console.error = () => {};
    try {
      assert.doesNotThrow(() => webhooks.recordWebhookUse('id1'));
      assert.equal(fs.readFileSync(file, 'utf8'), '{"not":"an array"}');
      await withServer(
        (req, res) => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          if (url.pathname.startsWith('/webhook')) {
            void routes.handleIncomingWebhook(req, res, url);
            return;
          }
          void router.handle(ctx, req, res, url);
        },
        async (baseUrl) => {
          assert.equal((await fetch(`${baseUrl}/api/webhooks`)).status, 500);
          const rPost = await fetch(`${baseUrl}/api/webhooks`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Should Not Wipe' }),
          });
          assert.equal(rPost.status, 500);
          const rPatch = await fetch(`${baseUrl}/api/webhooks/id1`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ allowReply: true }),
          });
          assert.equal(rPatch.status, 500);
          assert.equal((await fetch(`${baseUrl}/api/webhooks/id1`, { method: 'DELETE' })).status, 500);

          const rHook = await fetch(`${baseUrl}/webhook/tdwh_${'a'.repeat(43)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello' }),
          });
          assert.equal(rHook.status, 503);
        },
      );
    } finally {
      console.error = origError;
    }

    assert.equal(fs.readFileSync(file, 'utf8'), '{"not":"an array"}');
  });
});

test('webhook base: a tailnet or Taskdesk network name is never offered as public', () => {
  const pick = routes.pickWebhookBase;
  const mesh = { name: 'taskdesk.mesh.internal', control: 'https://192-0-2-7.sslip.io' };
  // A real public name (a reverse proxy) wins over private ones.
  assert.deepEqual(pick({ server: true, publicHosts: ['srv.tailxxxx.ts.net', 'taskdesk.example.com'], requestHost: 'srv.tailxxxx.ts.net', rawHost: null, mesh }), { url: 'https://taskdesk.example.com', public: true });
  // Only a tailnet name: shown, but marked private.
  assert.deepEqual(pick({ server: true, publicHosts: ['srv.tailxxxx.ts.net'], requestHost: 'srv.tailxxxx.ts.net', rawHost: null }), { url: 'https://srv.tailxxxx.ts.net', public: false });
  // The Taskdesk network: its name and its control host (Headscale holds 443) are private.
  assert.equal(pick({ server: true, publicHosts: ['taskdesk.mesh.internal', '192-0-2-7.sslip.io'], requestHost: 'taskdesk.mesh.internal', rawHost: null, mesh }).public, false);
  assert.equal(pick({ server: true, publicHosts: [], requestHost: '100.64.0.5', rawHost: null }).public, false);
  assert.deepEqual(pick({ server: false, publicHosts: [], requestHost: null, rawHost: '127.0.0.1:5270' }), { url: 'http://127.0.0.1:5270', public: false });
  assert.equal(pick({ server: true, publicHosts: [], requestHost: 'taskdesk.example.com', rawHost: null }).public, true);
});

describe('GitHub PR events go to the task that worked on the PR', () => {
  const repo = { full_name: 'acme/app' };
  const gh = (event: string) => ({ sender: 'GitHub', event });
  const run = (conclusion: string, prs = [{ number: 12 }]) => ({
    action: 'completed',
    repository: repo,
    workflow_run: { name: 'test', conclusion, head_branch: 'fix-login', head_sha: 'abcdef1234567890', html_url: 'https://github.com/acme/app/actions/runs/1', pull_requests: prs },
  });
  const review = (state: string, assoc: string, by = 'rev') => ({
    action: 'submitted',
    repository: repo,
    pull_request: { number: 12, user: { login: 'agent-login' } },
    review: { state, body: 'Please handle the empty case.', author_association: assoc, user: { login: by }, html_url: 'https://github.com/acme/app/pull/12#pullrequestreview-1' },
  });
  const comment = (assoc: string, by = 'rev', onPr = true) => ({
    action: 'created',
    repository: repo,
    issue: { number: 12, user: { login: 'agent-login' }, ...(onPr ? { pull_request: { url: 'x' } } : {}) },
    comment: { body: 'Can you add a test?', author_association: assoc, user: { login: by }, html_url: 'https://github.com/acme/app/pull/12#issuecomment-1' },
  });

  test('which events count, and only from people with write access who are not the PR author', () => {
    const wakes = (obj: unknown, event: string) => webhooks.githubPr(obj as Record<string, unknown>, gh(event))?.nums ?? null;
    const pr = webhooks.githubPr(run('failure'), gh('workflow_run'));
    assert.deepEqual(pr && { repo: pr.repo, nums: pr.nums, by: pr.by }, { repo: 'acme/app', nums: [12], by: undefined });
    assert.equal(pr!.text, 'About acme/app #12, a pull request this task worked on. CI failure: test on fix-login. https://github.com/acme/app/actions/runs/1');
    assert.deepEqual(wakes(run('success'), 'workflow_run'), [], 'a green run is a PR event that wakes nothing');
    assert.deepEqual(wakes({ ...run('failure'), action: 'requested' }, 'workflow_run'), []);
    assert.deepEqual(wakes(run('failure', []), 'workflow_run'), [], 'a fork PR: GitHub names no PR');
    const suite = webhooks.githubPr({ action: 'completed', repository: repo, check_suite: { conclusion: 'timed_out', head_branch: 'b', app: { name: 'Buildkite' }, pull_requests: [{ number: 3 }, { number: 3 }] } }, gh('check_suite'));
    assert.deepEqual(suite?.nums, [3]);
    assert.match(suite!.text, /CI timed_out: Buildkite on b\.$/);

    const changes = webhooks.githubPr(review('changes_requested', 'MEMBER'), gh('pull_request_review'));
    assert.match(changes!.text, /Review by rev \(changes requested\): Please handle the empty case\./);
    assert.equal(changes!.by, 'rev');
    assert.deepEqual(wakes(review('commented', 'OWNER'), 'pull_request_review'), [12]);
    assert.deepEqual(wakes({ ...review('commented', 'OWNER'), review: { ...review('commented', 'OWNER').review, body: null } }, 'pull_request_review'), [], 'a reply on the diff without words');
    assert.deepEqual(wakes(review('approved', 'OWNER'), 'pull_request_review'), []);
    assert.deepEqual(wakes(review('changes_requested', 'NONE'), 'pull_request_review'), [], 'a stranger on a public repo');
    assert.deepEqual(wakes(review('changes_requested', 'CONTRIBUTOR'), 'pull_request_review'), []);
    assert.deepEqual(wakes(review('commented', 'OWNER', 'agent-login'), 'pull_request_review'), [], "the agent's own review");

    assert.match(webhooks.githubPr(comment('COLLABORATOR'), gh('issue_comment'))!.text, /Comment by rev: Can you add a test\?/);
    assert.deepEqual(wakes(comment('MEMBER', 'agent-login'), 'issue_comment'), [], "the agent's own comment");
    assert.deepEqual(wakes({ ...comment('MEMBER'), comment: { body: 'x', author_association: 'MEMBER' } }, 'issue_comment'), [], 'no login to compare');
    assert.deepEqual(wakes({ ...comment('MEMBER'), action: 'edited' }, 'issue_comment'), []);
    assert.equal(wakes(comment('MEMBER', 'rev', false), 'issue_comment'), null, 'a comment on an issue is no PR event');
    assert.equal(wakes({ action: 'opened', repository: repo, issue: { title: 'x' } }, 'issues'), null);

    assert.equal(wakes({ ...run('failure'), repository: { full_name: 'acme/app/../x' } }, 'workflow_run'), null);
    assert.equal(webhooks.githubPr(run('failure'), { sender: 'Sentry', event: 'workflow_run' }), null);
    assert.deepEqual(wakes({ ...run('failure'), workflow_run: { ...run('failure').workflow_run, pull_requests: [{ number: -1 }, { number: '7' }, null] } }, 'workflow_run'), []);
    // The whole JSON still starts a task when nothing routes it.
    const parsed = webhooks.parseWebhookPayload(JSON.stringify(run('failure')), 'application/json', { sender: 'GitHub', event: 'workflow_run' });
    assert.ok(parsed.ok && parsed.payload.pr && parsed.payload.text.includes('"head_branch"'));
  });

  test('finds the open task whose agent named the PR, newest first, never /pull/123 for /pull/12', async () => {
    const store = await import('./store.ts');
    const mk = (title: string, owner?: string) => {
      const t = store.createTask({ prompt: title, cwd: tmpDir, model: 'sonnet', title });
      if (owner) store.updateTask(t.id, { owner });
      return t.id;
    };
    const tool = (id: string, result: string) => store.addEvent(id, { kind: 'tool', name: 'Bash', summary: 'gh pr create', input: 'gh pr create --fill', result });
    const longer = mk('other PR');
    tool(longer, 'https://github.com/acme/app/pull/123');
    const pasted = mk('person pasted it');
    store.addEvent(pasted, { kind: 'user', text: 'look at https://github.com/acme/app/pull/12', by: { kind: 'person' }, mode: 'wait' } as never);
    const archived = mk('archived one');
    tool(archived, 'https://github.com/acme/app/pull/12');
    store.updateTask(archived, { status: 'archived' });
    const someoneElse = mk('a teammate', 'bob');
    tool(someoneElse, 'https://github.com/acme/app/pull/12');
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/app', nums: [12] }), null);
    const side = store.createTask({ prompt: 'a side chat', cwd: tmpDir, model: 'sonnet', title: 'side', sideOf: someoneElse });
    tool(side.id, 'https://github.com/acme/app/pull/12');
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/app', nums: [12] }), null, 'a side chat reads its main task, it did not work on the PR');

    const opened = mk('opened it');
    tool(opened, 'Creating pull request for fix-login into main\n\nhttps://github.com/ACME/app/pull/12\n');
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/app', nums: [12] }), opened);
    assert.deepEqual(store.getTask(opened)?.prs, ['acme/app#12'], 'found through the PR index the store keeps');
    assert.equal(webhooks.taskForPr('bob', { repo: 'acme/app', nums: [12] }), someoneElse);
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/ap', nums: [12] }), null);
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/app', nums: [1] }), null);

    const later = mk('reported it done');
    store.addEvent(later, { kind: 'done', summary: 'Fixed the login.', links: [{ label: 'PR', url: 'https://github.com/acme/app/pull/12' }] } as never);
    assert.equal(webhooks.taskForPr(null, { repo: 'acme/app', nums: [12] }), later);
  });

  test('over HTTP: only a webhook that may reply wakes the task; others start a task as before', async () => {
    const replies: { taskId: string; prompt: string }[] = [];
    const started: string[] = [];
    const store = await import('./store.ts');
    const t = store.createTask({ prompt: 'p', cwd: tmpDir, model: 'sonnet', title: 'http' });
    store.addEvent(t.id, { kind: 'assistant', text: 'Opened https://github.com/acme/app/pull/77' });
    const replying = webhooks.createWebhook(null, { name: 'GitHub', allowReply: true }).token;
    const plain = webhooks.createWebhook(null, { name: 'GitHub plain' }).token;
    await withServer(
      (req, res) => {
        void routes.handleIncomingWebhook(req, res, new URL(req.url ?? '/', 'http://127.0.0.1'), {
          startTask: async (_ctx, opts) => {
            started.push(opts.title ?? '');
            return { status: 201, body: { ok: true, taskId: 'new', created: true } };
          },
          replyTask: (_ctx, taskId, opts) => {
            replies.push({ taskId, prompt: opts.prompt });
            return { status: 200, body: { ok: true, taskId, created: false } };
          },
          githubLogin: async () => 'The-Person',
        });
      },
      async (baseUrl) => {
        let n = 0;
        const send = (token: string, event: string, body: unknown) =>
          fetch(`${baseUrl}/webhook/${token}`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-github-event': event, 'x-github-delivery': `d-${++n}` },
            body: new URLSearchParams({ payload: JSON.stringify(body) }).toString(),
          });
        const failed = run('failure', [{ number: 77 }]);
        const r = await send(replying, 'workflow_run', failed);
        assert.equal(r.status, 200);
        assert.deepEqual(await r.json(), { ok: true, taskId: t.id, created: false });
        assert.equal(replies.length, 1);
        assert.match(replies[0].prompt, /untrusted input/);
        assert.match(replies[0].prompt, /About acme\/app #77, a pull request this task worked on\. CI failure: test on fix-login/);
        assert.doesNotMatch(replies[0].prompt, /"pull_requests"/, 'the short note, not the whole JSON');

        const onPr77 = (assoc: string, by: string) => ({ ...comment(assoc, by), issue: { number: 77, user: { login: 'someone' }, pull_request: {} } });
        const reviewed = await send(replying, 'issue_comment', onPr77('MEMBER', 'rev'));
        assert.equal(reviewed.status, 200);
        assert.match(replies[1].prompt, /Comment by rev: Can you add a test\?/);

        assert.equal((await send(plain, 'workflow_run', failed)).status, 201, 'no Allow replies: a new task as before');
        const ignored = await send(replying, 'issue_comment', onPr77('NONE', 'stranger'));
        assert.equal(ignored.status, 202, 'a stranger reaches no agent, old or new');
        assert.deepEqual(await ignored.json(), { ok: true, ignored: true });
        assert.equal((await send(replying, 'issue_comment', onPr77('OWNER', 'the-person'))).status, 202, "the person's own words (their gh login) on someone else's PR");
        assert.equal((await send(replying, 'workflow_run', run('success', [{ number: 77 }]))).status, 202, 'a green run');
        assert.equal((await send(replying, 'workflow_run', run('failure', [{ number: 78 }]))).status, 201, 'no task worked on #78: a new task');
        assert.equal(replies.length, 2);
        assert.equal(started.length, 2);
      },
    );
  });
});
