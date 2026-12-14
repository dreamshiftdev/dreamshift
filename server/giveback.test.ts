// Stop gives queued messages back (#3032): POST /api/tasks/:id/take-back hands the person who wrote them the texts of
// the messages Stop took out of the chat, once, oldest first; an agent never gets them. Calls the route in-process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-giveback-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam'), person('tess', 'Tess')] }));

const store = await import('./store.ts');
const { callApi, agentCtx } = await import('./tools.ts');
const { dropUnread } = await import('./giveback.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

type Ctx = Parameters<typeof callApi>[0];
const as = (p: string): Ctx => ({ person: p, actor: { kind: 'person', person: p } });
const SAM = as('sam');
const TESS = as('tess');
type Voice = { id: string; seconds: number; state: 'done'; text: string; asText: true };

/** A task of sam whose queued messages (oldest first) Stop took out of the chat. */
function seed(msgs: (string | { text: string; voice: Voice })[]) {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  const evIds = msgs.map((m) => store.addEvent(t.id, { kind: 'user', by: 'person', person: 'sam', mode: 'continue', queued: true, ...(typeof m === 'string' ? { text: m } : m) }).id);
  dropUnread(t.id, [{ evIds }]);
  return t;
}
async function take(ctx: Ctx, id: string) {
  const r = await callApi(ctx, 'POST', `/api/tasks/${id}/take-back`);
  return { status: r.status, body: r.body as { texts?: string[]; error?: string } };
}

test('the text Stop took out goes back to its writer, oldest first, once', async () => {
  // Given
  const t = seed(['and update the docs', 'and the changelog']);
  // When: tess asks first, then sam twice.
  const tess = await take(TESS, t.id);
  const sam = await take(SAM, t.id);
  const again = await take(SAM, t.id);
  // Then
  assert.deepEqual([tess.body, sam.body, again.body, store.getTask(t.id)?.backFor], [{ texts: [] }, { texts: ['and update the docs', 'and the changelog'] }, { texts: [] }, []]);
});

test("an agent's take-back is refused", async () => {
  // Given
  const t = seed(['and update the docs']);
  // When
  const r = await take(agentCtx(t), t.id);
  // Then
  assert.deepEqual({ status: r.status, body: r.body, backFor: store.getTask(t.id)?.backFor }, { status: 403, body: { error: 'Only a person takes back their own messages.' }, backFor: ['sam'] });
});

test('two devices of the writer ask at once: one gets the text', async () => {
  // Given
  const t = seed(['and update the docs']);
  // When
  const both = await Promise.all([take(SAM, t.id), take(SAM, t.id)]);
  // Then
  assert.deepEqual(both.map((r) => r.body.texts).sort((a, b) => (a?.length ?? 0) - (b?.length ?? 0)), [[], ['and update the docs']]);
});

test('dictated text with files comes back with its words before the files', async () => {
  // Given: a dictated message ("and the tests") sent with typed text and a file.
  const t = seed([{ text: 'see the notes\n\nAttached files (open them with the Read tool):\n- /tmp/notes.txt\n\nand the tests', voice: { id: 'v1', seconds: 2, state: 'done', text: 'and the tests', asText: true } }]);
  // When
  const r = await take(SAM, t.id);
  // Then
  assert.deepEqual(r.body, { texts: ['see the notes\n\nand the tests\n\nAttached files (open them with the Read tool):\n- /tmp/notes.txt'] });
});

test("a note of Taskdesk's that Stop finds unread stays in the chat, no longer queued", () => {
  // Given
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  const ev = store.addEvent(t.id, { kind: 'user', by: 'system', text: 'Sam is closing the computer now', mode: 'continue', queued: true });
  // When
  dropUnread(t.id, [{ evIds: [ev.id] }]);
  // Then
  const after = store.getEvents(t.id).find((e) => e.id === ev.id);
  assert.deepEqual({ shown: !!after, queued: after && 'queued' in after ? after.queued : undefined, backFor: store.getTask(t.id)?.backFor ?? [] }, { shown: true, queued: false, backFor: [] });
});
