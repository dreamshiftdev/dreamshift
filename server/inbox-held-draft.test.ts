// A held reply on a channel not sent in code (Telegram here): the agent sends the held text, while a newer draft
// written in the conversation while it waited stays ready; the agent's report records the held text, not that draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-held-draft-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_SECRETS = 'file';

const inbox = await import('./inbox.ts');
const out = await import('./inboxsend.ts');
const routes = await import('./routes/inbox.ts');
const store = await import('./store.ts');
const runner = await import('./runner.ts');

test('a held reply on a non-code channel keeps a newer draft and reports the held text', async () => {
  const src = inbox.addSource(null, { channel: 'telegram', account: '@held' }).source;
  const t = inbox.upsertThread(null, { source: src.id, ext: 'p1', people: ['Ann'], messages: [{ id: 'm1', from: 'Ann', at: 1000, text: 'Hi' }], draft: { text: 'First draft' } });
  // The conversation's own session receives the Send note.
  const task = store.createTask({ prompt: 'x', cwd: dir, model: 'm', channel: 'inbox', title: 'Ann' });
  inbox.linkThreadTask(null, t.id, task.id);
  try {
    const key = 'held-draft-1';
    const { item } = await out.createSend(null, { key, kind: 'reply', thread: t.id, body: { text: 'First draft' }, sendAt: Date.now() + 60_000 });
    // The person writes a newer draft while the send later waits.
    inbox.updateThread(null, t.id, { draft: 'Newer draft written while waiting' }, 'person');

    const r = await routes.sendHeld(null, item);
    assert.equal(r.ok, true);
    let thread = inbox.findThread(null, t.id)!;
    assert.equal(thread.draft?.text, 'Newer draft written while waiting', 'the newer draft stays');
    assert.equal(thread.draft?.state, 'ready', 'and stays ready, not sending');
    assert.equal(thread.pendingSend?.text, 'First draft', 'the held text is the one being sent');

    await until('the session was told to send the held text', () => store.getEvents(task.id).some((e) => e.kind === 'user' && e.text.includes('\nFirst draft\n')));
    const sentNote = store.getEvents(task.id).find((e) => e.kind === 'user' && e.text.includes('\nFirst draft\n'));
    assert.ok(sentNote && sentNote.kind === 'user' && !sentNote.text.includes('Newer draft written while waiting'), 'the note carries the held text, not the newer draft');

    inbox.markSent(null, t.id, { messageId: 'm-held', url: 'https://example.test/m-held' });
    thread = inbox.findThread(null, t.id)!;
    assert.equal(thread.pendingSend, undefined);
    assert.equal(thread.draft?.text, 'Newer draft written while waiting');
    assert.equal(thread.draft?.state, 'ready');
    assert.equal(thread.messages.at(-1)?.id, 'm-held');
    assert.equal(thread.messages.at(-1)?.text, 'First draft', 'the held text is what was sent, not the newer draft');
    assert.equal(thread.messages.at(-1)?.fromMe, true);
  } finally {
    runner.stop(task.id);
  }
});
