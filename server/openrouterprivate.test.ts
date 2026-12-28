// OpenRouter in Dreamshift's own loop asks only for providers that keep the data private (OPENROUTER_PRIVATE). A model
// that has none answers 404 "No endpoints found matching your data policy": the chat says what to do in plain words,
// with no bug report offer and no Care row, since nothing in Dreamshift is broken. Any other 404 still offers one.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-orprivate-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_LOOP_CONTEXT = '200000'; // no lookup of OpenRouter's public model list
delete process.env.TASKDESK_MODE;

/** What the model answers to a step: 200, or a 404 with this message. */
let refuse: string | null = null;
/** The body of the last step the loop sent. */
let sent: Record<string, unknown> = {};
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    const j = JSON.parse(body || '{}') as Record<string, unknown>;
    if (j.tools) sent = j;
    if (refuse && j.tools) return void res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: refuse, code: 404 } }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 1 } }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));

// OpenRouter's address is fixed in the app (addProvider refuses another): the saved table points it at the mock.
const OPENROUTER = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', key: 'OPENROUTER_API_KEY', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/api`, models: ['vendor/free-model'] };
fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'providers.json'), JSON.stringify([OPENROUTER]));

const store = await import('./store.ts');
const { isRunning, send } = await import('./runner.ts');
const { loadCare } = await import('./care.ts');
const { putSecret } = await import('./secrets.ts');
putSecret('', { name: 'OPENROUTER_API_KEY', value: 'x-not-real' });
const { OPENROUTER_PRIVATE, noPrivateEndpoint } = await import('./openrouterprivate.ts');
const p = OPENROUTER;

after(() => void model.close());

/** A chat whose one turn the model answers with `refusal` (a 404), or 200 when null. */
async function turn(refusal: string | null) {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'vendor/free-model', provider: p.id });
  refuse = refusal;
  await send(id, 'hello', 'wait', 'person');
  await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  const events = store.getEvents(id);
  return {
    id,
    errors: events.flatMap((e) => (e.kind === 'error' ? [e.text] : [])),
    offers: events.filter((e) => e.kind === 'ask' && e.proposal?.kind === 'bug').length,
    care: loadCare(null).failures.filter((f) => f.task === id).length,
  };
}

test('every loop step to OpenRouter asks only for providers that neither store nor train on the data', async () => {
  await turn(null);
  assert.deepEqual(sent.provider, { data_collection: 'deny' });
  assert.deepEqual(OPENROUTER_PRIVATE, { provider: { data_collection: 'deny' } });
});

test('a model with no private provider says to pick another model, with no bug report and no Care row', async () => {
  const r = await turn('No endpoints found matching your data policy (Free model training). Configure: https://openrouter.ai/settings/privacy');
  assert.deepEqual(r.errors, [noPrivateEndpoint(404, 'No endpoints found matching your data policy')]);
  assert.match(r.errors[0]!, /Pick another model: ⌘⇧M/);
  assert.equal(store.getTask(r.id)!.pending, 'error');
  assert.equal(r.offers, 0);
  assert.equal(r.care, 0);
});

test('any other 404 of OpenRouter still offers a bug report', async () => {
  const r = await turn('The route the loop asked for does not exist here');
  assert.equal(r.errors.length, 1);
  assert.equal(r.offers, 1);
  assert.equal(r.care, 1);
});

test('the data-policy rule reads only that 404', () => {
  assert.equal(noPrivateEndpoint(404, '{"error":{"message":"No endpoints found that support tool use"}}'), null);
  assert.equal(noPrivateEndpoint(400, 'No endpoints found matching your data policy'), null);
  assert.ok(noPrivateEndpoint(404, '{"error":{"message":"No endpoints found matching your data policy"}}'));
});
