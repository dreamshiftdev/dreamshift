// DELETE /api/mesh/shares/:id: the owner or an admin may stop a share link. The admin override is the admin person's
// own click, not an admin's task agent's (actor agent or via); otherwise a prompt-injected agent can stop another
// person's published dev-server/preview link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-meshshare-agent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_')) delete process.env[k];

const person = (id: string, name: string, admin: boolean) => ({
  id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin,
  git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', false)] }));

const { callApi } = await import('./tools.ts');
const { createShare, getShare, resetShareCache } = await import('./meshshare.ts');

const ann: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const annAgent: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'agent', taskId: 't1', person: 'ann' } };
const annVia: Parameters<typeof callApi>[0] = { person: 'ann', actor: { kind: 'person', person: 'ann' }, via: 't1' };

test('an admin agent cannot delete another person\'s share link; an admin person still can', async () => {
  resetShareCache();
  const share = createShare({ port: 43210, label: 'Bob dev', owner: 'bob' });
  const asAgent = await callApi(annAgent, 'DELETE', `/api/mesh/shares/${share.id}`);
  assert.equal(asAgent.status, 403, JSON.stringify(asAgent.body));
  assert.ok(getShare(share.id), 'the share is still there after the agent call');
  const asVia = await callApi(annVia, 'DELETE', `/api/mesh/shares/${share.id}`);
  assert.equal(asVia.status, 403, JSON.stringify(asVia.body));
  assert.ok(getShare(share.id), 'the share is still there after the via agent call');

  const asAdmin = await callApi(ann, 'DELETE', `/api/mesh/shares/${share.id}`);
  assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
  assert.equal(getShare(share.id), undefined, 'the admin person can still stop it');
});
