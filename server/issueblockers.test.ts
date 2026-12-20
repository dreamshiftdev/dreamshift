// Blocked by (docs/todos.md "Blocked by"; server/issues.ts `blockedBy`, `checkWaiting`): loops are refused, a to-do given
// to an agent starts once every blocker is done (once), one whose blocker is Won't do goes back to its person, and the
// chat's first message carries the finished blockers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-blockers-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const issues = await import('./issues.ts');
const me = { person: null };

const started: string[] = [];
const back: [string, string[]][] = [];
let chat = 0;
// As the real route (POST /api/tasks with `todo`): the to-do gets its chat (startedByAgent) before the call returns.
issues.setWaitHooks({
  start: async (i) => {
    started.push(i.key);
    issues.startedByAgent(null, i.id, `abcd${String(++chat).padStart(4, '0')}`);
  },
  needsYou: (i, keys) => void back.push([i.key, keys]),
});
const settle = () => new Promise((r) => setImmediate(r));

test('loops and unknown blockers are refused; keys and ids both work; a blocker is kept once', () => {
  const a = issues.addIssue(me, { text: 'Ship the build' });
  const b = issues.addIssue(me, { text: 'Write the release notes', blockedBy: [a.key, a.id] });
  assert.deepEqual(b.blockedBy, [a.id]);
  assert.throws(() => issues.updateIssue(me, a.key, { blockedBy: [b.key] }), new RegExp(`${b.key} already waits for ${a.key}`));
  assert.throws(() => issues.updateIssue(me, a.key, { blockedBy: [a.key] }), /cannot wait for itself/);
  const c = issues.addIssue(me, { text: 'Tell the team', blockedBy: [b.key] });
  assert.throws(() => issues.updateIssue(me, a.key, { blockedBy: [c.key] }), /loop/, 'a loop over three');
  assert.throws(() => issues.updateIssue(me, a.key, { blockedBy: ['NOPE-1'] }), /No to-do "NOPE-1"/);
  assert.equal(issues.updateIssue(me, b.key, { blockedBy: [] }).blockedBy, undefined, 'an empty list takes them off');
});

test('a person\'s own blocked to-do waits; one handed to an agent starts once every blocker is done, once', async () => {
  started.length = 0;
  const a = issues.addIssue(me, { text: 'Build A' });
  const b = issues.addIssue(me, { text: 'Build B' });
  const own = issues.addIssue(me, { text: 'Mine, no agent', blockedBy: [a.key] });
  const w = issues.addIssue(me, { text: 'Deploy', blockedBy: [a.key, b.key], agentWhenReady: true });
  const ag = issues.addIssue(me, { text: 'Agent issue', assignee: 'agent', blockedBy: [a.key] });
  issues.updateIssue(me, a.key, { status: 'done' });
  await settle();
  assert.deepEqual(started, [ag.key], 'only the agent one whose one blocker is done');
  issues.updateIssue(me, b.key, { status: 'done' });
  await settle();
  assert.deepEqual(started.sort(), [ag.key, w.key].sort());
  assert.ok(!started.includes(own.key), 'a to-do the person does never starts by itself');
  // Started, it has its chat: no second start.
  assert.ok(issues.findIssue(null, w.id)?.agentTask);
  assert.equal(issues.findIssue(null, w.id)?.agentWhenReady, undefined);
  issues.updateIssue(me, a.key, { notes: 'touched' });
  await settle();
  assert.equal(started.length, 2);
});

test('a blocker that is Won\'t do sends the waiting to-do back to its person instead of starting it', async () => {
  started.length = 0;
  back.length = 0;
  const a = issues.addIssue(me, { text: 'Get the budget' });
  const b = issues.addIssue(me, { text: 'Get approval' });
  const w = issues.addIssue(me, { text: 'Order the laptops', assignee: 'agent', blockedBy: [a.key, b.key] });
  issues.updateIssue(me, a.key, { status: 'canceled' });
  await settle();
  assert.deepEqual(back, [], 'still waits for the open one');
  issues.updateIssue(me, b.key, { status: 'done' });
  await settle();
  assert.deepEqual(started, []);
  assert.deepEqual(back, [[w.key, [a.key]]]);
  const now = issues.findIssue(null, w.id)!;
  assert.equal(now.assignee, 'me', 'its person now');
  assert.equal(now.status, 'todo');
  assert.ok(now.activity?.some((x) => x.text.includes(`${a.key} won't be done`)));
});

test('the chat\'s first message names the finished blockers with what their chat did', async () => {
  const { todoTaskPrompt } = await import('./prompts.ts');
  const a = issues.addIssue(me, { text: 'Ship the build', status: 'done' });
  const w = issues.addIssue(me, { text: 'Write the release notes', blockedBy: [a.key] });
  const after = issues.doneBlockers(w);
  assert.deepEqual(after, [{ key: a.key, text: 'Ship the build' }]);
  const p = todoTaskPrompt('Alice', { text: w.text, key: w.key, after: [{ ...after[0], task: 'feed0001', summary: 'Built 1.4 and\nuploaded it.' }] }, { path: '', body: '' });
  assert.match(p, new RegExp(`- ${a.key}: Ship the build \\(its chat: feed0001`));
  assert.match(p, /What it did: Built 1\.4 and uploaded it\./);
});
