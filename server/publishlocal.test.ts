// The local browser's HTML file read for Publish (routes/publish.ts localFile): only this task's own token, only HTML,
// no adjacent files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-publocal-data-'));
process.env.TASKDESK_DATA = data;
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-publocal-work-')));
const lb = await import('./localbrowser.ts');
const { localFile } = await import('./routes/publish.ts');

fs.mkdirSync(path.join(work, 'site/img'), { recursive: true });
fs.writeFileSync(path.join(work, 'site/plan.html'), '<title>Plan</title><link rel="stylesheet" href="app.css"><img src="img/a.svg"><img src="../outside.svg"><img src=".env.png">');
fs.writeFileSync(path.join(work, 'site/app.css'), 'h1{color:red}');
fs.writeFileSync(path.join(work, 'site/img/a.svg'), '<svg/>');
fs.writeFileSync(path.join(work, 'site/.env.png'), 'SECRET');
fs.writeFileSync(path.join(work, 'outside.svg'), '<svg id="out"/>');
fs.writeFileSync(path.join(work, 'site/notes.md'), '# hi');
after(() => {
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

test('localFile: only the selected file, even when it references other files', () => {
  const url = lb.localBrowserUrlFor({ id: 't1', cwd: work }, 'site/plan.html');
  const r = localFile('t1', url);
  assert.ok(!('error' in r), JSON.stringify(r));
  if ('error' in r) return;
  assert.equal(r.title, 'Plan');
  assert.equal(r.html, fs.readFileSync(path.join(work, 'site/plan.html'), 'utf8'));
  assert.match(r.event, /^file:[a-f0-9]{64}$/);
});

test('localFile: another task’s token, a file that is not HTML, or a bad address is refused', () => {
  const url = lb.localBrowserUrlFor({ id: 't1', cwd: work }, 'site/plan.html');
  assert.deepEqual(localFile('t2', url), { error: 'No such page in this chat.' });
  assert.deepEqual(localFile('t1', url.replace('plan.html', 'notes.md')), { error: 'Only an HTML page can be published.' });
  assert.deepEqual(localFile('t1', '/local-browser/nope/plan.html'), { error: 'No such page in this chat.' });
  assert.deepEqual(localFile('t1', url.replace('plan.html', '..%2F..%2Fetc%2Fpasswd')), { error: 'No such page in this chat.' });
});
