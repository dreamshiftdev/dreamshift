// providers.ts save: a write that fails part way keeps the providers saved before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-providers-'));
process.env.TASKDESK_DATA = dir;
const { addProvider, listProviders } = await import('./providers.ts');

test('a full disk while saving keeps the list saved before', () => {
  addProvider({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
  assert.deepEqual(listProviders().map((p) => p.id), ['claude', 'ollama']);
  const write = fs.writeFileSync;
  // The disk fills up half way through the next write.
  (fs as { writeFileSync: unknown }).writeFileSync = (file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, ...rest: unknown[]) => {
    write(file, String(data).slice(0, String(data).length / 2), ...(rest as []));
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  };
  try {
    assert.throws(() => addProvider({ kind: 'lmstudio', baseUrl: 'http://127.0.0.1:1234' }), /ENOSPC/);
  } finally {
    (fs as { writeFileSync: unknown }).writeFileSync = write;
  }
  assert.deepEqual(listProviders().map((p) => p.id), ['claude', 'ollama']);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('providers')), ['providers.json']);
  fs.rmSync(dir, { recursive: true, force: true });
});
