// A scheduled job without a title is named by a small model (nameJobs in runner.ts): the name keeps the characters
// that belong to it, and only what the model puts around it goes.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-jobname-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

/** What the model answers now. */
let answer = '';
const model = http.createServer((q, res) => {
  q.resume().on('end', () => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
after(() => void model.close());

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { nameJobs } = await import('./runner.ts');
const p = providers.addProvider({ kind: 'lmstudio', name: 'Local', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

/** The name a job without a title gets when the model answers `text`. */
async function named(text: string) {
  answer = text;
  const { id } = store.createTask({ prompt: 'x', cwd: dir, model: 'mock', provider: p.id });
  store.updateTask(id, { workflow: { jobs: [{ id: 'job', cron: '0 9 * * *', prompt: 'Check the mail. Then report.', nextRunAt: Date.now() + 3600_000 }] } });
  await nameJobs(id);
  return store.getTask(id)!.workflow!.jobs[0].title;
}

test("a job's name keeps apostrophes, dots and stars that belong to it", async () => {
  for (const name of ["Check Alex's inbox", 'Node.js release watch', 'Watch example.com', 'Lint *.ts files']) assert.equal(await named(name), name);
});

test('quotes, Markdown marks and the final period around the name go, and only its first line counts', async () => {
  for (const text of ['"Morning summary"', '**Morning summary**', '`Morning summary`.', 'Morning summary.\nIt runs every day.']) assert.equal(await named(text), 'Morning summary', text);
});

test('without a usable answer the job is named after its prompt', async () => {
  assert.equal(await named(''), 'Check the mail');
});
