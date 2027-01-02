// Who may see a media file on a shared server (routes/media.ts mayView): only what the file's owner (or their agent)
// showed in a task the person may read. Text another person can put into an event (a to-do, an activity row's task
// title, a tool call) unlocks nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediaaccess-'));
const people = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediaaccess-home-'));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = people;
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob'), person('carol', 'Carol')] }));

const { reloadPeople } = await import('./people.ts');
reloadPeople();
const store = await import('./store.ts');
const { mayView, mediaSpans } = await import('./routes/media.ts');

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const shots = path.join(people, 'td-bob', 'ui-walkthroughs');
fs.mkdirSync(shots, { recursive: true });
const file = (name: string) => {
  const f = path.join(shots, name);
  fs.writeFileSync(f, 'png');
  return fs.realpathSync(f);
};
const bobTask = () => store.createTask({ prompt: 'p', cwd: path.join(people, 'td-bob'), model: 'opus', owner: 'bob', createdBy: { kind: 'person', person: 'bob' } });

test('a to-do, an activity row or a tool call that names the file shares nothing', () => {
  const t = bobTask();
  const f = file('todo.png');
  store.addEvent(t.id, { kind: 'done', summary: 'Done.', links: [], todos: [{ text: 'x' }] } as never);
  const done = store.getEvents(t.id).find((e) => e.kind === 'done')!;
  // A teammate edits a to-do's text (a patch of the done card).
  store.patchEvent(t.id, done.id, { todos: [{ text: f }] });
  store.addEvent(t.id, { kind: 'activity', act: 'reply', text: 'Message from the agent of', ref: { id: 'x', title: f } } as never);
  store.addEvent(t.id, { kind: 'tool', name: 'Read', summary: f, input: f } as never);
  assert.equal(mayView(ann, { file: f }), false);
});

test('the owner\'s card media and the agent\'s text share the file; a patch that adds card media is seen at once', () => {
  const t = bobTask();
  const f1 = file('card.png');
  const f2 = file('later.png');
  const f3 = file('said.png');
  store.addEvent(t.id, { kind: 'ask', question: 'Look', options: [], links: [], commands: [], media: [f1] } as never);
  assert.equal(mayView(ann, { file: f1 }), true);
  assert.equal(mayView(ann, { file: f2 }), false);
  const ask = store.getEvents(t.id).find((e) => e.kind === 'ask')!;
  store.patchEvent(t.id, ask.id, { media: [f1, f2] });
  assert.equal(mayView(ann, { file: f2 }), true);
  store.addEvent(t.id, { kind: 'assistant', text: `The shot is at ${f3}.` } as never);
  assert.equal(mayView(ann, { file: f3 }), true);
});

const stackCard = (o: object) => ({ id: 'ui-1', question: 'Ship it?', options: [{ label: 'Ship' }], links: [], rev: 1, state: 'open', ...o });

test('a stack card shares the pictures it shows, not a path it only names', () => {
  const t = bobTask();
  // The name of the first picture starts with the name of another file.
  const [before, after, context, link, note] = ['context.png-before.png', 'after.png', 'context.png', 'link.png', 'note.png'].map(file);
  const card = {
    context: `Replaces ${context}`,
    links: [{ label: 'Draft', url: `https://example.com${link}` }],
    decision: { option: 0, label: 'Ship', reply: 'Ship', note, by: 'ann', at: Date.now() },
  };
  store.addEvent(t.id, { kind: 'stack', title: 'UI', cards: [stackCard({ ...card, media: [before] })] } as never);
  assert.equal(mayView(ann, { file: before }), true);
  for (const f of [context, link, note]) assert.equal(mayView(ann, { file: f }), false, f);
  const ev = store.getEvents(t.id).find((e) => e.kind === 'stack')!;
  store.patchEvent(t.id, ev.id, { cards: [stackCard({ ...card, media: [after] })] });
  assert.equal(mayView(ann, { file: after }), true);
  assert.equal(mayView(ann, { file: before }), false);
});

test('an answer on a card shares its pictures, from the time it was given', () => {
  const carols = path.join(people, 'td-carol', 'ui-walkthroughs', 'carols.png');
  const ownerless = path.join(data, 'uploads', '2026-12-01', 'ownerless.png');
  for (const f of [carols, ownerless]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'png');
  }
  const others = [carols, ownerless].map((f) => fs.realpathSync(f));
  for (const kind of ['ask', 'done', 'stack']) {
    const t = bobTask();
    const [shown, named, asked] = ['shown', 'named', 'asked'].map((n) => file(`${kind}-${n}.png`));
    const qa = [{ id: 'q-1', q: `And ${asked}?`, by: 'ann', at: Date.now(), a: `Not ${named}`, aAt: Date.now(), media: [shown, ...others] }];
    const card = { ask: { question: 'q', options: [], links: [], commands: [], qa }, done: { summary: 's', links: [], qa }, stack: { title: 'UI', cards: [stackCard({ qa })] } }[kind];
    store.addEvent(t.id, { kind, ...card } as never);
    // The card is from before files had an owner, the answer is not.
    store.patchEvent(t.id, store.getEvents(t.id).find((e) => e.kind === kind)!.id, { at: Date.parse('2026-12-01T00:00:00Z') });
    assert.equal(mayView(ann, { file: shown }), true, kind);
    for (const f of [named, asked, ...others]) assert.equal(mayView(ann, { file: f }), false, `${kind} ${f}`);
  }
});

test('mediaSpans extracts media paths and finishes in linear time on 50,000 slashes', () => {
  assert.deepEqual(mediaSpans(JSON.stringify('see /a/b.png and /c/d.JPG, not /e/f.png.bak')), ['/a/b.png', '/c/d.JPG']);
  assert.deepEqual(mediaSpans(JSON.stringify('I/O, see /a/b.png\n/c/d.webp')), ['/O, see /a/b.png', '/c/d.webp']);
  const t0 = performance.now();
  assert.deepEqual(mediaSpans(JSON.stringify('/'.repeat(50_000))), []);
  assert.ok(performance.now() - t0 < 50, 'should finish in <50 ms');
});

test('after a handover, a path the old owner\'s agent named before stays theirs: it does not share the new owner\'s file', async () => {
  const { takeHandover } = await import('./handover.ts');
  const f = file('handover.png');
  fs.mkdirSync(path.join(people, 'td-ann'), { recursive: true });
  const t = store.createTask({ prompt: 'p', cwd: path.join(people, 'td-ann'), model: 'opus', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } });
  store.addEvent(t.id, { kind: 'assistant', text: `See ${f}.` } as never);
  // No look before the handover: the first read of the chat comes after it (as after a restart).
  store.updateTask(t.id, { ownerOffer: { to: 'bob', from: 'ann', at: Date.now() } });
  const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
  const out = takeHandover(bob, store.getTask(t.id)!);
  assert.equal('owner' in out && out.owner, 'bob');
  assert.equal(store.getTask(t.id)?.owner, 'bob');
  assert.equal(mayView(ann, { file: f }), false);
  // What Bob's agent shows after the handover is his to share.
  await until('the clock to pass the handover', () => Date.now() > store.getTask(t.id)!.pastOwners!.at(-1)!.until, 1000, { poll: 1 });
  store.addEvent(t.id, { kind: 'assistant', text: `Now: ${f}` } as never);
  assert.equal(mayView(ann, { file: f }), true);
});

test('a look reads a chat once: one that left memory unchanged is not read again, a change in it still counts', () => {
  const t = bobTask();
  const other = bobTask();
  const [f, later] = ['once.png', 'once-later.png'].map(file);
  store.addEvent(t.id, { kind: 'assistant', text: `See ${f}.` } as never);
  store.addEvent(other.id, { kind: 'assistant', text: 'No picture.' } as never);
  assert.equal(mayView(ann, { file: f }), true);
  assert.equal(mayView(ann, { file: later }), false); // every chat is looked at
  store.sweepEvents(0);
  assert.equal(mayView(ann, { file: f }), true);
  assert.equal(mayView(ann, { file: later }), false);
  for (const id of [t.id, other.id]) assert.equal(store.eventsLoaded(id), false, 'the chat stays out of memory');
  // A new event, then a patch, in the chat that left memory.
  const said = store.addEvent(t.id, { kind: 'assistant', text: `And ${later}.` } as never);
  store.sweepEvents(0);
  assert.equal(mayView(ann, { file: later }), true);
  store.patchEvent(t.id, said.id, { text: 'Nothing.' });
  store.sweepEvents(0);
  assert.equal(mayView(ann, { file: later }), false);
});

test('the first look starts with the newest chats of the file\'s owner, not with the chats made last', () => {
  // A Bot's chat: made long ago, worked in now.
  const bot = bobTask();
  const f = file('newest.png');
  store.addEvent(bot.id, { kind: 'assistant', text: `See ${f}.` } as never);
  const idle = bobTask();
  store.addEvent(idle.id, { kind: 'assistant', text: 'Idle.' } as never);
  store.getTask(bot.id)!.updatedAt = Date.now() + 60_000;
  store.sweepEvents(0);
  assert.equal(mayView(ann, { file: f }), true);
  assert.equal(store.eventsLoaded(idle.id), false, 'the idle chat is not read');
});

test('a chat that could not be read is read again at the next look', () => {
  const t = bobTask();
  const f = file('unread.png');
  store.addEvent(t.id, { kind: 'assistant', text: `See ${f}.` } as never);
  store.sweepEvents(0);
  const log = path.join(data, 'events', `${t.id}.jsonl`);
  fs.renameSync(log, `${log}.away`);
  fs.mkdirSync(log); // EISDIR: a read error, not an empty chat
  assert.equal(mayView(ann, { file: f }), false);
  fs.rmdirSync(log);
  fs.renameSync(`${log}.away`, log);
  assert.equal(mayView(ann, { file: f }), true);
});

test('a deleted chat shares nothing any more, also when a new chat gets its id', () => {
  const t = bobTask();
  const f = file('deleted.png');
  // As after a restart: the chat is on disk and nothing in it changed in this process.
  fs.writeFileSync(path.join(data, 'events', `${t.id}.jsonl`), `${JSON.stringify({ id: 'e1', at: Date.now(), kind: 'assistant', text: `See ${f}.` })}\n`);
  assert.equal(mayView(ann, { file: f }), true);
  store.deleteTask(t.id);
  store.createTask({ id: t.id, prompt: 'p', cwd: path.join(people, 'td-bob'), model: 'opus', owner: 'bob' } as never);
  assert.equal(mayView(ann, { file: f }), false);
});

test('an event whose write waits for a retry shares its picture, also once the chat was read again', (ctx) => {
  const t = bobTask();
  const f = file('waiting.png');
  store.addEvent(t.id, { kind: 'assistant', text: 'Start.' } as never);
  store.sweepEvents(0);
  const log = path.join(data, 'events', `${t.id}.jsonl`);
  const [read, append] = [fs.readFileSync, fs.appendFileSync];
  const fail = (real: (...a: never[]) => unknown) => (...a: unknown[]) => {
    if (a[0] === log) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    return real(...(a as never[]));
  };
  const r = ctx.mock.method(fs, 'readFileSync', fail(read as never) as never);
  const w = ctx.mock.method(fs, 'appendFileSync', fail(append as never) as never);
  store.addEvent(t.id, { kind: 'assistant', text: `See ${f}.` } as never);
  r.mock.restore();
  assert.equal(mayView(ann, { file: f }), true, 'while the line waits');
  w.mock.restore();
  store.flushTasks();
  store.sweepEvents(0);
  assert.equal(mayView(ann, { file: f }), true, 'once it is on disk');
  assert.equal(store.getEvents(t.id).length, 2);
});
