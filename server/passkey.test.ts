import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { DONE, macScript, parseAnswer, parsePayload, relayOrigin, relayTimeout } from './passkey.ts';
import { PasskeyRelay } from './passkeyrelay.ts';
import { chromeBin, withChrome } from './testchrome.ts';

test('only https sites (and localhost) are relayed, never a path or a fake origin', () => {
  assert.equal(relayOrigin('https://app.example.com'), 'https://app.example.com');
  assert.equal(relayOrigin('http://localhost:5173'), 'http://localhost:5173');
  assert.equal(relayOrigin('http://example.com'), null);
  assert.equal(relayOrigin('https://app.example.com/admin'), null);
  assert.equal(relayOrigin('null'), null);
  assert.equal(relayOrigin('file:///etc/passwd'), null);
  assert.equal(relayOrigin(42), null);
});

test('page messages are checked', () => {
  assert.deepEqual(parsePayload('{"id":3,"op":"get","publicKey":{"challenge":{"$b":"AA"}}}'), { id: 3, op: 'get', publicKey: { challenge: { $b: 'AA' } } });
  assert.deepEqual(parsePayload('{"id":3,"cancel":true}'), { id: 3, cancel: true });
  assert.equal(parsePayload('{"id":3,"op":"delete","publicKey":{}}'), null);
  assert.equal(parsePayload('{"id":-1,"op":"get","publicKey":{}}'), null);
  assert.equal(parsePayload('{"id":1,"op":"get","publicKey":[]}'), null);
  assert.equal(parsePayload('nope'), null);
  assert.equal(parsePayload('x'.repeat(70_000)), null);
});

test('the Mac gets the site timeout within 2 .. 3 min', () => {
  assert.equal(relayTimeout({}), 120_000);
  assert.equal(relayTimeout({ timeout: 5_000 }), 120_000);
  assert.equal(relayTimeout({ timeout: 60_000 }), 120_000);
  assert.equal(relayTimeout({ timeout: 150_000 }), 150_000);
  assert.equal(relayTimeout({ timeout: 10_000_000 }), 180_000);
});

test('parseAnswer keeps a long error message whole at 300 characters', () => {
  const r = parseAnswer(JSON.stringify({ error: { name: 'NotAllowedError', message: `${'x'.repeat(299)}\u{1F600}tail` } }));
  assert.ok('error' in r);
  assert.equal(r.error.message, 'x'.repeat(299));
});

test('answers from the Mac are checked; error names stay DOMException names', () => {
  assert.deepEqual(parseAnswer('{"error":{"name":"NotAllowedError","message":"cancelled"}}'), { error: { name: 'NotAllowedError', message: 'cancelled' } });
  assert.deepEqual(parseAnswer('{"error":{"name":"<script>","message":"x"}}'), { error: { name: 'NotAllowedError', message: 'x' } });
  assert.equal('error' in parseAnswer('{"credential":{"id":"a"}}'), true);
  assert.equal('credential' in parseAnswer('{"credential":{"id":"a","rawId":"a","response":{"clientDataJSON":"e30"}}}'), true);
  assert.equal('error' in parseAnswer(''), true);
});

const b64u = (s: string) => Buffer.from(s, 'base64url');

test('a passkey made and used in the server browser is the Mac authenticator’s, for the page’s own challenge', { skip: !chromeBin && 'needs Chrome' }, async () => {
  // The site: a page that registers a passkey, then signs in with it (rp localhost).
  const page = `<!doctype html><title>site</title><script>
    const ch = (n) => Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) % 256);
    window.run = async () => {
      const made = await navigator.credentials.create({ publicKey: { rp: { name: 'Site', id: 'localhost' }, user: { id: new Uint8Array([1, 2, 3]), name: 'p@example.com', displayName: 'P' }, challenge: ch(1), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' } } });
      const used = await navigator.credentials.get({ publicKey: { challenge: ch(2), rpId: 'localhost', allowCredentials: [{ type: 'public-key', id: made.rawId }], userVerification: 'required' } });
      const b = (x) => btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      // Sites patch the credential they get, as on a native one (GitHub's webauthn code assigns toJSON).
      let patched = false;
      try { used.toJSON = () => ({ patched: true }); patched = used.toJSON().patched === true; } catch {}
      return JSON.stringify({
        patched,
        isCred: made instanceof PublicKeyCredential && used instanceof PublicKeyCredential,
        isAssertion: used.response instanceof AuthenticatorAssertionResponse,
        sameId: made.id === used.id && b(made.rawId) === made.id,
        madeClient: new TextDecoder().decode(made.response.clientDataJSON),
        usedClient: new TextDecoder().decode(used.response.clientDataJSON),
        publicKey: b(made.response.getPublicKey()),
        alg: made.response.getPublicKeyAlgorithm(),
        authData: b(used.response.authenticatorData),
        signature: b(used.response.signature),
        expected1: b(ch(1)), expected2: b(ch(2)),
        ext: typeof used.getClientExtensionResults(),
      });
    };
  </script>`;
  const srv = http.createServer((req, res) => {
    res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/html' });
    res.end(req.url === '/' ? page : 'not found');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const origin = `http://localhost:${(srv.address() as { port: number }).port}`;
  try {
    await withChrome([], async ({ cdp: m }) => {
      await withChrome([], async ({ mux: serverMux }) => {
        // The "Mac": its own Chrome with a platform authenticator (Touch ID stands in), one tab of the site kept open.
        const { targetId: macTab } = await m.call<{ targetId: string }>('Target.createTarget', { url: `${origin}/robots.txt` });
        const { sessionId: ms } = await m.call<{ sessionId: string }>('Target.attachToTarget', { targetId: macTab, flatten: true });
        await m.call('WebAuthn.enable', {}, ms);
        await m.call('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } }, ms);
        await new Promise((r) => setTimeout(r, 500));
        const asked: string[] = [];
        const said: string[] = [];
        const relay = new PasskeyRelay({
          profile: 't',
          ready: () => true,
          say: (t) => said.push(t),
          relay: async (req, ms2) => {
            asked.push(`${req.op} ${req.origin}`);
            const r = await m.call<{ result: { value: unknown } }>('Runtime.evaluate', { expression: macScript(req.op, req.publicKey), awaitPromise: true, returnByValue: true, userGesture: true }, ms, ms2);
            return { output: JSON.stringify(r.result.value) };
          },
        });
        await relay.watch(serverMux);
        const { cdp: s } = await serverMux.caller('internal');
        const { targetId } = await s.call<{ targetId: string }>('Target.createTarget', { url: `${origin}/` });
        const { sessionId } = await s.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
        // Wait until the page's script has loaded and the relay has set up the page (a fixed sleep was too short on a busy CI runner).
        for (let i = 0; i < 150; i++) {
          const t = await s.call<{ result: { value: string } }>('Runtime.evaluate', { expression: `typeof run + ' ' + typeof globalThis[${JSON.stringify(DONE)}]`, returnByValue: true }, sessionId);
          if (t.result.value === 'function function') break;
          await new Promise((r) => setTimeout(r, 100));
        }
        const r = await s.call<{ result: { value: string }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression: 'run()', awaitPromise: true, returnByValue: true }, sessionId, 60_000);
        assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails));
        const v = JSON.parse(r.result.value);
        assert.deepEqual(asked, [`create ${origin}`, `get ${origin}`]);
        assert.equal(said.length, 2);
        assert.equal(v.isCred, true);
        assert.equal(v.isAssertion, true);
        assert.equal(v.sameId, true);
        assert.equal(v.ext, 'object');
        assert.equal(v.patched, true, 'the page can assign to the credential (GitHub does: "Cannot assign to read only property toJSON")');
        const made = JSON.parse(v.madeClient);
        const used = JSON.parse(v.usedClient);
        assert.equal(made.type, 'webauthn.create');
        assert.equal(made.origin, origin);
        assert.equal(made.challenge, v.expected1);
        assert.equal(used.type, 'webauthn.get');
        assert.equal(used.origin, origin);
        assert.equal(used.challenge, v.expected2);
        // The site can check the signature with the key it got at registration.
        assert.equal(v.alg, -7);
        const key = crypto.createPublicKey({ key: b64u(v.publicKey), format: 'der', type: 'spki' });
        const signed = Buffer.concat([b64u(v.authData), crypto.createHash('sha256').update(Buffer.from(v.usedClient)).digest()]);
        assert.equal(crypto.verify('sha256', signed, key, b64u(v.signature)), true);
        // Passkey autofill (conditional) stays with the browser.
        const c = await s.call<{ result: { value: string } }>('Runtime.evaluate', { expression: `navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32) } }).then(() => 'resolved', (e) => e.name)`, awaitPromise: true, returnByValue: true }, sessionId, 5_000).catch(() => ({ result: { value: 'pending' } }));
        assert.notEqual(c.result.value, 'resolved');
        assert.equal(asked.length, 2);
      });
    });
  } finally {
    srv.close();
  }
});

test('without a Mac the page gets NotAllowedError at once and the live view says why', { skip: !chromeBin && 'needs Chrome' }, async () => {
  const srv = http.createServer((_req, res) => res.end('<!doctype html><title>x</title>'));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const origin = `http://localhost:${(srv.address() as { port: number }).port}`;
  try {
    await withChrome([], async ({ mux: serverMux }) => {
      const said: string[] = [];
      await new PasskeyRelay({ profile: 't', ready: () => false, say: (t) => said.push(t), relay: async () => ({ error: 'unused' }) }).watch(serverMux);
      const { cdp: s } = await serverMux.caller('internal');
      const { targetId } = await s.call<{ targetId: string }>('Target.createTarget', { url: `${origin}/` });
      const { sessionId } = await s.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
      await new Promise((r) => setTimeout(r, 800));
      const r = await s.call<{ result: { value: string } }>('Runtime.evaluate', { expression: `navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32) } }).then(() => 'ok', (e) => e.name)`, awaitPromise: true, returnByValue: true }, sessionId, 10_000);
      assert.equal(r.result.value, 'NotAllowedError');
      assert.match(said[0], /Mac/);
    });
  } finally {
    srv.close();
  }
});

test('the relay log line names who answered on the Mac and the start of each credential id, nothing secret', async () => {
  const { relayLogLine } = await import('./passkey.ts');
  const line = relayLogLine({ rpId: 'example.com', challenge: { $b: 'c2VjcmV0' }, allowCredentials: [{ type: 'public-key', id: { $b: 'AAAABBBBCCCCDDDD' } }] }, JSON.stringify({ diag: { origin: 'https://example.com', native: false }, credential: { id: 'ZZZZYYYYXXXXWWWW', rawId: 'x', response: { clientDataJSON: 'x', signature: 'sig' } } }));
  assert.equal(line, 'rpId example.com, allow AAAABBBBCC, Mac tab https://example.com answered by a password manager (override), credential ZZZZYYYYXX…');
  assert.doesNotMatch(line, /c2VjcmV0|sig/);
});
