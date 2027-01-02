// A local call whose sender the lookup cannot name (docs/local-callers.md): it stays an agent's, the service log says
// so once a minute instead of on every request, and a refusal through WSL's relay says why and what to do (#8807).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Ctx } from './ctx.ts';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-refusal-'));
process.env.TASKDESK_DATA = data;
const { failedCallerLog } = await import('./localcaller.ts');
const { withLocalCaller } = await import('./identity.ts');
const { LOCAL_CTX, byAgent } = await import('./ctx.ts');
const { Router, json } = await import('./routes/router.ts');
const botsRoute = await import('./routes/bots.ts');
const { saveSettings } = await import('./settings.ts');
const mobileRoute = await import('./routes/mobile.ts');
const { PHONE_PERSON_ONLY } = await import('./mobile.ts');
const { RELAY_REFUSAL } = await import('./identity.ts');
const { serverTextIn } = await import('../web/i18n/server.ts');

after(() => fs.rmSync(data, { recursive: true, force: true }));

const REFUSED = 'The sign-in is the person’s own.';
const rules = () => ({ self: -1, personTerminals: new Set<number>(), knownTask: () => false, agentDirs: [] });

/** Sends `times` requests to a server that refuses agents; the connection's other end belongs to `owner`. */
async function ask(owner: number | undefined, times = 1, answer?: (ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse) => unknown) {
  const lookup = async () => ({ peers: [], procs: new Map(), owner });
  const s = http.createServer((req, res) => {
    void withLocalCaller(req, LOCAL_CTX, rules, { platform: 'linux', lookup }).then((ctx) => (answer ? answer(ctx, req, res) : byAgent(ctx) ? json(res, 403, { error: REFUSED, code: 'x' }) : json(res, 200, {})));
  });
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const lines: string[] = [];
  const log = console.log;
  console.log = (m: string) => void lines.push(m);
  try {
    const url = `http://127.0.0.1:${(s.address() as net.AddressInfo).port}/`;
    const answers = [];
    for (let i = 0; i < times; i++) {
      const r = await fetch(url);
      answers.push({ status: r.status, body: (await r.json()) as Record<string, unknown> });
    }
    return { answers, lines: lines.filter((l) => l.startsWith('[callers]')) };
  } finally {
    console.log = log;
    s.closeAllConnections();
    s.close();
  }
}

test('repeated requests of a caller the lookup cannot name are logged once', async () => {
  const { answers, lines } = await ask(4321, 5);
  assert.deepEqual(answers.map((a) => a.status), [403, 403, 403, 403, 403]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /acts as an agent.*uid 4321/);
});

test('the same line comes back after a minute, another reason at once', () => {
  const log = failedCallerLog();
  assert.deepEqual([log('a', 0), log('a', 59_999), log('b', 59_999), log('a', 60_000), log('a', 60_001)], [true, false, true, true, false]);
});

test('through a connection of root (WSL\'s relay): still refused, and the answer says why and what to do', async () => {
  const { answers } = await ask(0);
  assert.equal(answers[0].status, 403);
  assert.deepEqual(answers[0].body, { error: `${REFUSED} ${RELAY_REFUSAL}`, code: 'x' });
  assert.match(RELAY_REFUSAL, /WSL.*TASKDESK_LOCAL_CALLERS=off.*docs\/windows-wsl\.md/);
});

test('phone pairing, which sets its own headers, explains the refusal too', async () => {
  const router = new Router();
  mobileRoute.register(router);
  const { answers } = await ask(0, 1, (ctx, req, res) => router.handle(ctx, req, res, new URL('http://localhost/api/mobile/pair')));
  assert.deepEqual(answers[0], { status: 403, body: { error: `${PHONE_PERSON_ONLY} ${RELAY_REFUSAL}` } });
});

test('a refusal everyone gets (Bots are off) does not blame the relay', async () => {
  saveSettings({ bots: false });
  const router = new Router();
  botsRoute.register(router);
  const { answers } = await ask(0, 1, (ctx, req, res) => (req.method = 'POST', router.handle(ctx, req, res, new URL('http://localhost/api/bots/brief'))));
  assert.deepEqual(answers[0], { status: 403, body: { error: 'Bots are off.' } });
});

test('any other unknown caller gets the plain refusal', async () => {
  for (const owner of [undefined, 4321]) assert.deepEqual((await ask(owner)).answers[0].body, { error: REFUSED, code: 'x' });
});

test('the refusal and its reason are both translated', () => {
  for (const lang of ['de', 'es', 'fr'] as const) {
    const shown = serverTextIn(lang, `${REFUSED} ${RELAY_REFUSAL}`);
    assert.ok(shown.startsWith(serverTextIn(lang, REFUSED)) && serverTextIn(lang, REFUSED) !== REFUSED, shown);
    assert.ok(!shown.includes(RELAY_REFUSAL) && shown.includes('TASKDESK_LOCAL_CALLERS=off'), shown);
  }
});
