// A file typed as a new chat's folder: the picker says "Folder not found" and no chat starts (it failed later with
// "spawn ENOTDIR").
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chatfolder-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
const store = await import('./store.ts');
const tasks = await import('./routes/tasks.ts');
const system = await import('./routes/system.ts');
const { Router } = await import('./routes/router.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = path.join(dir, 'notes.txt');
fs.writeFileSync(file, 'x');

async function call(method: string, url: string, body?: unknown) {
  const router = new Router();
  tasks.register(router);
  system.register(router);
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, url, headers: {} });
  let status = 0;
  let out = '';
  const res = { headersSent: false, writeHead: (code: number) => ((status = code), res), setHeader: () => res, end: (chunk?: unknown) => ((out += chunk ?? ''), res) };
  await router.handle({ person: null, actor: { kind: 'person', person: null } } as never, req as never, res as never, new URL(url, 'http://localhost'));
  return { status, body: JSON.parse(out) };
}

test('a file as the folder starts no chat', async () => {
  const r = await call('POST', '/api/tasks', { prompt: 'hello', cwd: file });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'This folder does not exist.');
  assert.equal(store.listTasks().length, 0);
});

test('the folder picker says a file is no folder, and still takes a folder', async () => {
  const info = async (p: string) => (await call('GET', `/api/folder-info?cwd=${encodeURIComponent(p)}`)).body.exists;
  assert.equal(await info(file), false);
  assert.equal(await info(dir), true);
});
