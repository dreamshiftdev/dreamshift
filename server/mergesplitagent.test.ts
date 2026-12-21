// Merge and Split cards (streams.ts proposeMerge / proposeSplit, answered in answerProposal in routes/tasks.ts): like
// every other proposal, only the person's own click answers them. An agent (its `api` tool, `via` set) gets 403 and
// the card stays open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mergesplit-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const streams = await import('./streams.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

// Single-user: what the `api` tool of task `id` sends (tools.ts), and the person's own click.
const agentOf = (id: string) => ({ ...LOCAL_CTX, via: id });
const card = (taskId: string, kind: string) => store.getEvents(taskId).find((e) => e.kind === 'ask' && e.proposal?.kind === kind) as { id: string; answered?: boolean };

test('an agent cannot click Split on its own split card', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  streams.proposeSplit(t, { title: 'Docs', brief: 'Write the docs', reason: 'separate topic' });
  const before = store.listTasks().length;
  const r = await callApi(agentOf(t.id), 'POST', `/api/tasks/${t.id}/reply`, { text: 'split', askId: card(t.id, 'split').id });
  console.log(`[repro] agent POST /api/tasks/${t.id}/reply {text:"split"} -> ${r.status} ${JSON.stringify(r.body)}`);
  console.log(`[repro] tasks before: ${before}, after: ${store.listTasks().length}, card answered: ${card(t.id, 'split').answered === true}`);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(store.listTasks().length, before, 'no new chat');
  assert.notEqual(card(t.id, 'split').answered, true, 'the card stays open');
});

test('an agent cannot click Merge on its own merge card', async () => {
  const older = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const newer = store.createTask({ prompt: 'y', cwd: dir, model: 'opus' });
  streams.proposeMerge(newer, older, 'same branch');
  const r = await callApi(agentOf(newer.id), 'POST', `/api/tasks/${newer.id}/reply`, { text: 'merge', askId: card(newer.id, 'merge').id });
  console.log(`[repro] agent POST /api/tasks/${newer.id}/reply {text:"merge"} -> ${r.status} ${JSON.stringify(r.body)}`);
  console.log(`[repro] chat status after: ${store.getTask(newer.id)!.status}, card answered: ${card(newer.id, 'merge').answered === true}`);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.notEqual(store.getTask(newer.id)!.status, 'archived', 'the chat is not archived');
  assert.notEqual(card(newer.id, 'merge').answered, true, 'the card stays open');
});
