// The local browser preview refuses hidden or secret files and folders. A file inside a hidden folder used to
// slip through when its folder became the preview root: path.dirname(real) swallowed `.kube` (or `.config/gcloud`),
// leaving only a harmless basename for the secret check, and the preview served the credential file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-localbrowser-hidden-'));
const data = path.join(TMP, 'data');
const work = fs.mkdtempSync(path.join(TMP, 'work-'));
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;

const pv = await import('./localbrowser.ts');
const task = { id: 't1', cwd: work, home: work };

fs.mkdirSync(path.join(work, '.kube'), { recursive: true });
fs.writeFileSync(path.join(work, '.kube', 'config'), 'apiVersion: v1\nusers:\n- user:\n    token: SECRET\n');
fs.mkdirSync(path.join(work, 'site', '.git'), { recursive: true });
fs.writeFileSync(path.join(work, 'site', '.git', 'config'), '[remote "origin"]\n');
fs.writeFileSync(path.join(work, 'site', 'index.html'), '<p>ok</p>');

test('a file or folder inside a hidden or secret folder is refused, not turned into a root', () => {
  for (const p of ['.kube/config', '.kube', 'site/.git/config', 'site/.git']) {
    assert.throws(() => pv.localBrowserUrlFor(task, p), /hidden or secret/, p);
  }
  // Ordinary files still work.
  const ok = pv.localBrowserUrlFor(task, 'site/index.html');
  assert.equal(pv.resolveLocalBrowser(ok).kind, 'file');
});

test('a root token that already points at a hidden folder never serves its files', () => {
  const token = 'abcdefghijklmnopqrstuv';
  fs.writeFileSync(
    path.join(data, 'local-browser.json'),
    JSON.stringify([{ token, task: 't1', root: path.join(work, '.kube'), at: Date.now() }]),
  );
  pv.resetLocalBrowser();
  assert.equal(pv.resolveLocalBrowser(`/local-browser/${token}/config`).kind, 'missing');
});
