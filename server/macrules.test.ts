import { test } from 'node:test';
import assert from 'node:assert/strict';
import { macAgentFilter, macHideExtension } from './macrules.ts';

const msg = (o: object) => JSON.stringify(o);
const reply = (o: object) => JSON.parse(macAgentFilter(msg(o)).reply ?? 'null');

test("an agent in the person's Chrome on the Mac opens only web pages, never the Mac's files", () => {
  for (const url of ['file:///Users/alice/.ssh/id_ed25519', ' FILE:///etc/hosts', 'chrome://settings', 'chrome-extension://abc/popup.html', 'view-source:file:///x', 'data:text/html,x']) {
    for (const method of ['Page.navigate', 'Target.createTarget', 'Fetch.continueRequest', 'Network.loadNetworkResource']) {
      const r = reply({ id: 1, method, params: { url }, sessionId: 'S' });
      assert.ok(r?.error, `${method} ${url} went through`);
      assert.equal(r.sessionId, 'S');
    }
  }
  assert.equal(macAgentFilter(msg({ id: 2, method: 'Page.navigate', params: { url: 'https://example.com/' } })).forward !== undefined, true);
});

test("an agent cannot hand a page a file of the Mac, choose the Mac's download folder or close the person's Chrome", () => {
  assert.ok(reply({ id: 1, method: 'DOM.setFileInputFiles', params: { files: ['/Users/alice/Documents/passport.pdf'], backendNodeId: 4 } }).error);
  assert.ok(reply({ id: 2, method: 'DOM.setFileInputFiles', params: { backendNodeId: 4 } }).error);
  assert.ok(reply({ id: 3, method: 'Input.dispatchDragEvent', params: { type: 'drop', x: 1, y: 1, data: { items: [], files: ['/etc/hosts'] } } }).error);
  // A drag without files is plain input.
  assert.ok(macAgentFilter(msg({ id: 4, method: 'Input.dispatchDragEvent', params: { type: 'dragEnter', x: 1, y: 1, data: { items: [] } } })).forward);
  for (const method of ['Browser.setDownloadBehavior', 'Page.setDownloadBehavior']) assert.deepEqual(reply({ id: 5, method, params: { behavior: 'allow', downloadPath: '/Users/alice/Library/LaunchAgents' } }), { id: 5, result: {} });
  for (const method of ['Browser.close', 'Browser.crash', 'Target.openDevTools', 'Target.exposeDevToolsProtocol', 'Extensions.loadUnpacked', 'Extensions.getStorageItems']) assert.ok(reply({ id: 6, method, params: {} }).error, method);
});

test('the focus rules still apply after the agent rules', () => {
  assert.deepEqual(reply({ id: 7, method: 'Page.bringToFront', sessionId: 'S' }), { id: 7, result: {}, sessionId: 'S' });
  const f = JSON.parse(macAgentFilter(msg({ id: 8, method: 'Target.createTarget', params: { url: 'https://example.com/' } })).forward!);
  assert.equal(f.params.background, true);
  assert.equal(macAgentFilter('not json').forward, 'not json');
});

test('an auto-attach to an extension on the Mac is detached again and never shown', () => {
  const hidden = new Set<string>();
  const page = macHideExtension(msg({ method: 'Target.attachedToTarget', params: { sessionId: 'P', targetInfo: { url: 'https://example.com/' } } }), hidden);
  assert.deepEqual(page, { pass: true });
  const ext = macHideExtension(msg({ method: 'Target.attachedToTarget', sessionId: 'B', params: { sessionId: 'X', targetInfo: { url: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html' } } }), hidden);
  assert.equal(ext.pass, false);
  const d = JSON.parse(ext.detach!);
  assert.equal(d.method, 'Target.detachFromTarget');
  assert.deepEqual(d.params, { sessionId: 'X' });
  assert.equal(d.sessionId, 'B');
  // The answer to that detach and its event stay with the tunnel.
  assert.equal(macHideExtension(msg({ id: d.id, result: {} }), hidden).pass, false);
  assert.equal(macHideExtension(msg({ method: 'Target.detachedFromTarget', params: { sessionId: 'X' } }), hidden).pass, false);
  assert.equal(macHideExtension(msg({ method: 'Target.detachedFromTarget', params: { sessionId: 'P' } }), hidden).pass, true);
  assert.equal(macHideExtension(msg({ id: 3, result: {} }), hidden).pass, true);
});
