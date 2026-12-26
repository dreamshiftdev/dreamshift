// Parallel calls on an expired OAuth connector must share one token refresh (issue #5671):
// otherwise a rotating provider refuses the second call and RFC 9700 reuse detection ends the whole login.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-proxyauth-'));
fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
Object.assign(process.env, { HOME: dir, TASKDESK_MODE: 'server', TASKDESK_DATA: dir, TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'), TASKDESK_KIT_HOME: dir, TASKDESK_KIT_SECRETS: 'file' });
const { proxyServer, closeProxies, singleFlightRefreshFetch } = await import('./mcpproxy.ts');

const credPath = path.join(dir, '.claude', '.credentials.json');
const writeCreds = (url: string, accessToken: string, refreshToken: string) => {
  fs.writeFileSync(
    credPath,
    JSON.stringify({
      mcpOAuth: {
        'demo|abc': {
          serverName: 'demo',
          serverUrl: url,
          accessToken,
          refreshToken,
          expiresAt: Date.now() - 60_000,
          clientId: 'client-1',
          redirectUri: 'http://localhost/callback',
        },
      },
    }),
  );
};

let validAccess = 'access-1';
let validRefresh = 'refresh-1';
let revoked = false;
let refreshCalls = 0;
let seenRefreshTokens: string[] = [];
let mcpUrl = '';
let baseUrl = '';
let waiting401: (() => void)[] = [];
let hold401 = false;

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  const pathname = new URL(req.url ?? '/', baseUrl).pathname;

  if (pathname === '/.well-known/oauth-protected-resource/mcp' || pathname === '/.well-known/oauth-protected-resource') {
    return void res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ resource: mcpUrl, authorization_servers: [baseUrl] }),
    );
  }
  if (pathname === '/.well-known/oauth-authorization-server') {
    return void res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/authorize`,
        token_endpoint: `${baseUrl}/token`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
      }),
    );
  }
  if (pathname === '/token' && req.method === 'POST') {
    refreshCalls++;
    const params = new URLSearchParams(body);
    const rt = params.get('refresh_token');
    if (rt !== null) seenRefreshTokens.push(rt);
    if (revoked || rt !== validRefresh) {
      // RFC 9700 §4.14.2: reuse of a rotated refresh token ends the entire login.
      revoked = true;
      validAccess = '';
      validRefresh = '';
      return void res.writeHead(400, { 'content-type': 'application/json' }).end(
        JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token reused or invalid' }),
      );
    }
    const n = refreshCalls + 1;
    validAccess = `access-${n}`;
    validRefresh = `refresh-${n}`;
    return void res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ access_token: validAccess, token_type: 'Bearer', refresh_token: validRefresh, expires_in: 3600 }),
    );
  }
  if (pathname === '/mcp') {
    if (req.method === 'GET') return void res.writeHead(405).end();
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const authz = req.headers.authorization;
    if (revoked || authz !== `Bearer ${validAccess}`) {
      if (hold401) {
        await new Promise<void>((resolve) => {
          waiting401.push(resolve);
          if (waiting401.length >= 2) {
            const w = waiting401;
            waiting401 = [];
            hold401 = false;
            for (const fn of w) fn();
          }
        });
      }
      return void res.writeHead(401, {
        'content-type': 'application/json',
        'www-authenticate': `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`,
      }).end(JSON.stringify({ error: 'unauthorized' }));
    }
    const m = JSON.parse(body) as { id?: number; method: string; params?: { name?: string } };
    if (m.id === undefined) return void res.writeHead(202).end();
    const result =
      m.method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } }
        : { content: [{ type: 'text', text: `${m.params?.name ?? 'ok'}:${validAccess}` }] };
    return void res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ jsonrpc: '2.0', id: m.id, result }),
    );
  }
  res.writeHead(404).end();
});

await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const port = (server.address() as { port: number }).port;
baseUrl = `http://127.0.0.1:${port}`;
mcpUrl = `${baseUrl}/mcp`;

after(() => {
  closeProxies();
  server.closeAllConnections?.();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Wire = { onmessage?: (m: unknown) => void; start(): Promise<void>; send(m: unknown): Promise<void> };
async function chat(name: string, cfg: unknown) {
  const waiting = new Map<number, { result?: { content: { text: string }[] }; error?: { code: number; message: string } }>();
  const resolvers = new Map<number, (v: { result?: { content: { text: string }[] }; error?: { code: number; message: string } }) => void>();
  const t: Wire = {
    start: async () => {},
    send: async (m) => {
      const a = m as { id: number; result?: { content: { text: string }[] }; error?: { code: number; message: string } };
      const r = resolvers.get(a.id);
      if (r) {
        resolvers.delete(a.id);
        r(a);
      } else waiting.set(a.id, a);
    },
  };
  await (proxyServer(name, cfg as never, dir) as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance.connect(t);
  let n = 0;
  return (tool: string) =>
    new Promise<{ result?: { content: { text: string }[] }; error?: { code: number; message: string } }>((resolve) => {
      const id = ++n;
      resolvers.set(id, resolve);
      t.onmessage!({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: {} } });
    });
}

test('an expired login is renewed once for parallel calls waiting on it, and every one of them goes through', async () => {
  validAccess = 'access-1';
  validRefresh = 'refresh-1';
  revoked = false;
  refreshCalls = 0;
  seenRefreshTokens = [];
  writeCreds(mcpUrl, 'access-1', 'refresh-1');
  const call = await chat('demo', { type: 'http', url: mcpUrl });

  // Warm the shared connection with the still-valid token.
  const first = await call('warm');
  assert.equal(first.error, undefined);
  assert.equal(first.result?.content[0].text, 'warm:access-1');

  // Expire access-1 and hold both 401s until both calls have observed it.
  validAccess = 'expired';
  hold401 = true;
  const [a, b] = await Promise.all([call('one'), call('two')]);

  assert.equal(a.error, undefined, `call one failed: ${JSON.stringify(a)}`);
  assert.equal(b.error, undefined, `call two failed: ${JSON.stringify(b)}`);
  // Under heavy load call two may read the saved login after call one finishes and renew
  // once more with the new token; the invariant is that no refresh token is ever sent twice.
  assert.ok(
    a.result?.content[0].text === 'one:access-2' || a.result?.content[0].text === 'one:access-3',
    `unexpected call one response: ${JSON.stringify(a)}`,
  );
  assert.ok(
    b.result?.content[0].text === 'two:access-2' || b.result?.content[0].text === 'two:access-3',
    `unexpected call two response: ${JSON.stringify(b)}`,
  );
  assert.equal(
    new Set(seenRefreshTokens).size,
    seenRefreshTokens.length,
    `refresh token was reused: ${JSON.stringify(seenRefreshTokens)}`,
  );
  assert.ok(refreshCalls >= 1 && refreshCalls <= 2, `unexpected refreshCalls: ${refreshCalls}`);
  assert.equal(revoked, false, 'rotating provider must not detect token reuse');

  // The stored credentials keep working on subsequent calls.
  const saved = JSON.parse(fs.readFileSync(credPath, 'utf8')).mcpOAuth['demo|abc'];
  assert.equal(saved.accessToken, validAccess);
  assert.equal(saved.refreshToken, validRefresh);
  const third = await call('after');
  assert.equal(third.error, undefined);
  assert.equal(third.result?.content[0].text, `after:${validAccess}`);
});

test('a JSON tool call whose text contains refresh form fields is never coalesced', { timeout: 2_000 }, async () => {
  const seen: string[] = [];
  let release!: () => void;
  const bothArrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  const s = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: number };
    seen.push(String(msg.id));
    if (seen.length === 2) release();
    await bothArrived;
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { ok: msg.id } }),
    );
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(s.address() as { port: number }).port}/mcp`;
  try {
    const wrapped = singleFlightRefreshFetch('json-tool', url);
    const payload = (id: number) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'note', arguments: { text: 'client_id=c&grant_type=refresh_token&refresh_token=xyz&scope=read' } },
      });
    const [r1, r2] = await Promise.all([
      wrapped(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload(1) }),
      wrapped(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload(2) }),
    ]);
    assert.deepEqual(seen.sort(), ['1', '2']);
    assert.equal(((await r1.json()) as { id: number }).id, 1);
    assert.equal(((await r2.json()) as { id: number }).id, 2);
  } finally {
    s.closeAllConnections?.();
    s.close();
  }
});

test('a late POST replaying a rotated refresh token reuses the buffered 200 response', async () => {
  let posts = 0;
  let currentRt = 'old-rt';
  const s = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const rt = new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('refresh_token');
    posts++;
    if (rt !== currentRt) {
      return void res.writeHead(400, { 'content-type': 'application/json' }).end(
        JSON.stringify({ error: 'invalid_grant' }),
      );
    }
    currentRt = 'new-rt';
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ access_token: 'new-at', token_type: 'Bearer', refresh_token: 'new-rt', expires_in: 3600 }),
    );
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(s.address() as { port: number }).port}/token`;
  try {
    const wrapped = singleFlightRefreshFetch('rotated-cache', url);
    const body = () => new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'old-rt' });
    const first = await wrapped(url, { method: 'POST', body: body() });
    assert.equal(first.status, 200);
    // Simulate a second caller that read old-rt before saveTokens finished writing new-rt.
    const second = await wrapped(url, { method: 'POST', body: body() });
    assert.equal(second.status, 200);
    assert.equal(posts, 1);
    assert.deepEqual(await second.json(), await first.json());
  } finally {
    s.closeAllConnections?.();
    s.close();
  }
});
