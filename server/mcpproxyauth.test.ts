// Two concurrent calls on a connector with an expired OAuth login must share one refresh request.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdesk-mcp-auth-'));
fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
const credPath = path.join(dir, '.claude', '.credentials.json');
Object.assign(process.env, {
  HOME: dir,
  TASKDESK_DATA: dir,
  TASKDESK_MODE: 'server',
  TASKDESK_SECRETS_DIR: path.join(dir, 'secrets'),
  TASKDESK_KIT_HOME: dir,
  TASKDESK_KIT_SECRETS: 'file',
});

const { closeProxies, proxyServer } = await import('./mcpproxy.ts');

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
    const rt = new URLSearchParams(body).get('refresh_token');
    if (revoked || rt !== validRefresh) {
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
    if (req.method !== 'POST') return void res.writeHead(405).end();
    if (revoked || req.headers.authorization !== `Bearer ${validAccess}`) {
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
baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
mcpUrl = `${baseUrl}/mcp`;

after(() => {
  closeProxies();
  server.closeAllConnections?.();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Wire = { onmessage?: (m: unknown) => void; start(): Promise<void>; send(m: unknown): Promise<void> };
async function chat(name: string, cfg: unknown) {
  const resolvers = new Map<number, (v: { result?: { content: { text: string }[] }; error?: { code: number; message: string } }) => void>();
  const t: Wire = {
    start: async () => {},
    send: async (m) => {
      const a = m as { id: number; result?: { content: { text: string }[] }; error?: { code: number; message: string } };
      const r = resolvers.get(a.id);
      if (r) {
        resolvers.delete(a.id);
        r(a);
      }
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

test('two parallel calls with an expired login share one refresh request', async () => {
  validAccess = 'access-1';
  validRefresh = 'refresh-1';
  revoked = false;
  refreshCalls = 0;
  writeCreds(mcpUrl, 'access-1', 'refresh-1');
  const call = await chat('demo', { type: 'http', url: mcpUrl });

  const first = await call('warm');
  assert.equal(first.error, undefined);
  assert.equal(first.result?.content[0].text, 'warm:access-1');

  validAccess = 'expired';
  hold401 = true;
  const [a, b] = await Promise.all([call('one'), call('two')]);

  assert.equal(a.error, undefined, `call one failed: ${JSON.stringify(a)}`);
  assert.equal(b.error, undefined, `call two failed: ${JSON.stringify(b)}`);
  assert.equal(a.result?.content[0].text, 'one:access-2');
  assert.equal(b.result?.content[0].text, 'two:access-2');
  assert.equal(refreshCalls, 1);
  assert.equal(revoked, false);

  const saved = JSON.parse(fs.readFileSync(credPath, 'utf8')).mcpOAuth['demo|abc'];
  assert.equal(saved.accessToken, 'access-2');
  assert.equal(saved.refreshToken, 'refresh-2');
  const third = await call('after');
  assert.equal(third.error, undefined);
  assert.equal(third.result?.content[0].text, 'after:access-2');
});
