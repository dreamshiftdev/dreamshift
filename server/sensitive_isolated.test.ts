// Sensitive-site wipe across isolated browser contexts (Target.createBrowserContext): an agent can sign in there and
// close the tab; the cookie jar of that context is not the default one, so the wipe must read and clear every context.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Cookie } from './sitefilter.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sens-ctx-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(path.join(data, 'browser'), { recursive: true });
fs.writeFileSync(path.join(data, 'browser', 'sensitive-sites.json'), JSON.stringify({ sites: ['stripe.com'] }));
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { wipeSensitiveOnCdp } = await import('./browser.ts');

test('sensitive-site wipe clears cookies and storage in an isolated browser context too', async () => {
  const cookiesByContext = new Map<string, Cookie[]>([
    ['', [{ name: 'sid', value: 'secret', domain: '.stripe.com', path: '/', httpOnly: true }]],
    ['ctx-1', [{ name: 'sid', value: 'secret', domain: '.stripe.com', path: '/', httpOnly: true }, { name: 'other', value: 'keep', domain: '.github.com', path: '/' }]],
  ]);
  const targets = new Map<string, { id: string; context?: string; url: string }>();
  const sessions = new Map<string, string>();
  const calls: { method: string; params: Record<string, unknown>; context?: string }[] = [];
  let seq = 0;
  const contextOfSession = (sid?: string) => targets.get(sessions.get(sid ?? '') ?? '')?.context;
  const cdp = {
    async call(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
      calls.push({ method, params, context: contextOfSession(sessionId) });
      if (method === 'Target.getBrowserContexts') return { browserContextIds: ['ctx-1'] };
      if (method === 'Target.getTargets') return { targetInfos: [...targets.values()].map((t) => ({ targetId: t.id, type: 'page', url: t.url, ...(t.context ? { browserContextId: t.context } : {}) })) };
      if (method === 'Storage.getCookies') return { cookies: [...(cookiesByContext.get(String(params.browserContextId ?? '')) ?? [])] };
      if (method === 'Target.createTarget') {
        const id = `t${++seq}`;
        const context = typeof params.browserContextId === 'string' ? params.browserContextId : undefined;
        targets.set(id, { id, context, url: String(params.url ?? '') });
        return { targetId: id };
      }
      if (method === 'Target.attachToTarget') {
        const sid = `s${++seq}`;
        sessions.set(sid, String(params.targetId));
        return { sessionId: sid };
      }
      if (method === 'Network.deleteCookies') {
        const key = contextOfSession(sessionId) ?? '';
        const left = (cookiesByContext.get(key) ?? []).filter((c) => !(c.name === params.name && c.domain === params.domain && (c.path ?? '/') === (params.path ?? '/')));
        cookiesByContext.set(key, left);
        return {};
      }
      if (method === 'Storage.clearDataForOrigin') return {};
      if (method === 'Target.detachFromTarget') {
        sessions.delete(String(params.sessionId));
        return {};
      }
      if (method === 'Target.closeTarget') {
        targets.delete(String(params.targetId));
        return {};
      }
      throw new Error(`unexpected CDP call ${method}`);
    },
  };

  await wipeSensitiveOnCdp(cdp as never, 'default', 'turn');

  assert.deepEqual(cookiesByContext.get(''), [], 'default context Stripe cookie wiped');
  assert.deepEqual(cookiesByContext.get('ctx-1')?.map((c) => c.domain), ['.github.com'], 'isolated context Stripe cookie wiped, other site kept');
  const deleted = calls.filter((c) => c.method === 'Network.deleteCookies');
  assert.equal(deleted.length, 2, 'one deletion in the default context and one in the isolated context');
  assert.deepEqual(deleted.map((c) => c.context ?? '').sort(), ['', 'ctx-1']);
  const cleared = calls.filter((c) => c.method === 'Storage.clearDataForOrigin' && c.params.origin === 'https://stripe.com');
  assert.ok(cleared.some((c) => c.context === undefined) && cleared.some((c) => c.context === 'ctx-1'), 'storage cleared in both contexts');
  assert.equal(targets.size, 0, 'temporary blank tabs closed');
});
