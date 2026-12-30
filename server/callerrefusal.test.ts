// A local call whose sender the lookup cannot name (docs/local-callers.md): it stays an agent's, the service log says
// so once a minute instead of on every request (#8807).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-refusal-'));
process.env.TASKDESK_DATA = data;
const { failedCallerLog } = await import('./localcaller.ts');
const { withLocalCaller } = await import('./identity.ts');
const { LOCAL_CTX, byAgent } = await import('./ctx.ts');
const { json } = await import('./routes/router.ts');

after(() => fs.rmSync(data, { recursive: true, force: true }));

const REFUSED = 'The sign-in is the person’s own.';
const rules = () => ({ self: -1, personTerminals: new Set<number>(), knownTask: () => false, agentDirs: [] });

/** Sends `times` requests to a server that refuses agents; the connection's other end belongs to `owner`. */
async function ask(owner: number | undefined, times = 1) {
  const lookup = async () => ({ peers: [], procs: new Map(), owner });
  const s = http.createServer((req, res) => {
    void withLocalCaller(req, LOCAL_CTX, rules, { platform: 'linux', lookup }).then((ctx) => (byAgent(ctx) ? json(res, 403, { error: REFUSED, code: 'x' }) : json(res, 200, {})));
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
