// A file preview root remembers whose home its folder came from. After a task is handed to another person, the old
// token must not show the old owner's folder to the new owner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-lb-handover-data-'));
const homes = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-lb-handover-homes-')));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = homes;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(data, 'no-claude');
for (const u of ['td-ann', 'td-bob']) fs.mkdirSync(path.join(homes, u));
const person = (id: string) => ({ id, name: id, linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob')] }));
const work = path.join(homes, 'td-ann', 'work');
fs.mkdirSync(work);
fs.writeFileSync(path.join(work, 'page.html'), '<html><body>hi</body></html>');
fs.writeFileSync(path.join(work, 'internal.ts'), 'const internal = 1;');

const { reloadPeople } = await import('./people.ts');
const orig = console.error;
console.error = () => {};
reloadPeople();
console.error = orig;
const { createTask, updateTask } = await import('./store.ts');
const { localBrowserUrlFor } = await import('./localbrowser.ts');
const { mobileHandler, mobileTokenFor } = await import('./mobile.ts');
after(() => {
  // The data folder stays (the store may still write into it at exit), as in the other store tests.
  fs.rmSync(homes, { recursive: true, force: true });
});

test("a task's old file preview token cannot show the old owner's folder to the new owner", async () => {
  const task = createTask({ prompt: 'p', cwd: work, model: 'sonnet', owner: 'ann' });
  const url = localBrowserUrlFor(task, 'page.html');
  const folder = url.replace(/page\.html$/, '');
  updateTask(task.id, { owner: 'bob', cwd: work });
  const server = http.createServer(mobileHandler(async () => {}, () => {}));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = (u: string, token: string) => fetch(base + u, { headers: { authorization: `Bearer ${token}` }, redirect: 'manual' }).then(async (r) => ({ status: r.status, body: await r.text() }));
  try {
    // Before the fix Bob, now the owner, got 200 for the whole folder, including files Ann never opened.
    assert.equal((await get(url, mobileTokenFor('bob'))).status, 404);
    assert.equal((await get(folder + 'internal.ts', mobileTokenFor('bob'))).status, 404);
    assert.ok(!(await get(url, mobileTokenFor('bob'))).body.includes('hi'));
  } finally {
    server.close();
  }
});
