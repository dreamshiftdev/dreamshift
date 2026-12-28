// A question in the middle of a call (MCP elicitation) on the question card (callquestion.ts): the form's choices and typed
// fields, the owner's own answer goes to the call, and once the call stopped waiting nobody's answer counts any more.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-callquestion-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PUSH = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string, admin: boolean) => ({ id, name, linuxUser: `td-${id}`, admin, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', false), person('bob', 'Bob', true)] }));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { answerInCall, askInCall, cardOf, closeInCall, endAfterRestart, formOf, openCallOf, saidOn } = await import('./callquestion.ts');
const { cardOf: pushCardOf } = await import('./push.ts');
const { fieldsReply, replyWithFields } = await import('../web/cardparts.ts');
const { answerText, pagesOf } = await import('../web/multiask.ts');
const { closeProxies, proxyServer } = await import('./mcpproxy.ts');
const { dropEngineServers, handleEngineMcp, registerEngineServers } = await import('./enginemcp.ts');
type Ask = Extract<import('./store.ts').ChatEvent, { kind: 'ask' }>;
type Question = import('./callquestion.ts').CallQuestion;
after(() => {
  closeProxies();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const bob = { person: 'bob', actor: { kind: 'person' as const, person: 'bob' } };
const newTask = () => store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } });
const cards = (id: string) => store.getEvents(id).filter((e): e is Ask => e.kind === 'ask');
const openCard = (id: string) => cards(id).find((c) => !c.answered);
const reply = (who: typeof ann, id: string, text: string, askId: string) => callApi(who, 'POST', `/api/tasks/${id}/reply`, { text, askId });
const wait = (o: { signal?: AbortSignal; waitMs?: number; restarting?: boolean } = {}) => ({ signal: o.signal ?? new AbortController().signal, restarting: () => !!o.restarting, ...(o.waitMs ? { waitMs: o.waitMs } : {}) });

// What mongodb-mcp-server sends before delete-many.
const confirm = { type: 'object', properties: { confirmation: { type: 'string', title: 'Would you like to confirm?', enum: ['Yes', 'No'], enumNames: ['Yes, I confirm', 'No, I do not confirm'] } }, required: ['confirmation'] };
const erase: Question = { from: 'MongoDB', message: 'You are about to delete documents from the **sessions** collection.', schema: confirm, call: { tool: 'delete-many', input: { collection: 'sessions', filter: { expired: true } } } };
const project = {
  properties: {
    region: { title: 'Region', oneOf: [{ const: 'eu', title: 'Frankfurt' }, { const: 'us', title: 'Virginia: east; old' }] },
    name: { type: 'string', title: 'Name', minLength: 3 },
    parts: { type: 'array', title: 'Parts', items: { enum: ['api', 'web', 'jobs'] } },
    size: { type: 'integer', title: 'Size', minimum: 1, maximum: 8, default: 2 },
    mail: { type: 'string', title: 'Mail', format: 'email', description: 'Who gets the invoice' },
  },
  required: ['region', 'name'],
};

test('a form on the question card: its choices as options, one page each, and what must be typed as fields', () => {
  const card = cardOf({ from: 'Demo', message: 'New project' }, formOf(project) as never);
  assert.deepEqual(card, {
    question: 'Demo: Region',
    context: 'New project',
    options: [{ label: 'Frankfurt' }, { label: 'Virginia east, old' }],
    more: [{ question: 'Parts', options: [{ label: 'api' }, { label: 'web' }, { label: 'jobs' }], multi: true }],
    fields: [{ label: 'Name' }, { label: 'Size', placeholder: 'Optional', value: '2' }, { label: 'Mail', placeholder: 'Optional · Who gets the invoice' }],
    links: [],
  });
  assert.deepEqual(formOf({ properties: { x: { type: 'object' } }, required: ['x'] }), { cannot: 'x' });
  const two = formOf({ properties: { a: { title: 'Name', type: 'string' }, b: { title: 'Name', enum: ['x y', 'x  y'] } } }) as { title: string; choices: { label: string }[] | null }[];
  assert.deepEqual(two.map((f) => f.title), ['Name', 'Name (2)'], 'the answer tells them apart');
  assert.deepEqual(two[1].choices!.map((c) => c.label), ['x y', 'x y (2)']);
});

test('the call waits on a card under Needs you; the pick goes to the call, not to the agent', async () => {
  const t = newTask();
  store.updateTask(t.id, { status: 'working', busy: true });
  const answer = askInCall(t.id, erase, wait());
  const card = openCard(t.id)!;
  assert.equal(card.question, 'MongoDB: Would you like to confirm?');
  assert.match(card.context!, /You are about to delete documents[\s\S]*"expired": true/, "the connector's words and the call itself");
  assert.deepEqual(card.options.map((o) => o.label), ['Yes, I confirm', 'No, I do not confirm']);
  assert.equal(card.proposal, undefined, 'an ordinary question card');
  assert.equal(store.getTask(t.id)!.asking, true, 'it waits for the person while the agent works');
  assert.deepEqual(pushCardOf(store.getTask(t.id)!, store.getEvents(t.id)), { kind: 'ask', askId: card.id }, 'no one-tap yes on a lock screen');
  assert.equal((await reply(ann, t.id, 'Yes, I confirm', card.id)).status, 200);
  assert.deepEqual(await answer, { action: 'accept', content: { confirmation: 'Yes' } });
  assert.equal(openCard(t.id), undefined);
  assert.equal(store.getTask(t.id)!.asking, false);
  assert.equal(store.getTask(t.id)!.status, 'working', 'no new turn');
  assert.deepEqual(store.getEvents(t.id).flatMap((e) => (e.kind === 'user' ? [[e.text, e.by, e.person]] : [])), [['Yes, I confirm', 'person', 'ann']], 'the chat keeps the answer, as after every card');
});

test('a form with choices and typed fields: wrong values are named and the card stays, then every value has its type', async () => {
  const t = newTask();
  const answer = askInCall(t.id, { from: 'Demo', message: 'New project', schema: project }, wait());
  const card = openCard(t.id)!;
  const say = (region: number[], parts: number[], values: string[]) => replyWithFields(card.fields, values, answerText(pagesOf(card as never), [region, parts].map((picked) => ({ picked, other: null, skipped: !picked.length }))));
  for (const [text, error] of [
    [say([], [0], ['Shop', '2', '']), /“Region” needs an answer/],
    [say([1], [], ['', '2', '']), /“Name” needs an answer/],
    [say([1], [], ['ab', '2', '']), /“Name” must not have fewer than 3 characters/],
    [say([1], [], ['Shop', 'two', '']), /“Size” takes a number/],
    [say([1], [], ['Shop', '9', '']), /“Size” must be <= 8/],
    [say([1], [], ['Shop', '2', 'me']), /“Mail” must match format "email"/],
  ] as const) {
    const r = await reply(ann, t.id, text, card.id);
    assert.equal(r.status, 400);
    assert.match((r.body as { error: string }).error, error);
    assert.ok(openCard(t.id));
  }
  assert.equal((await reply(ann, t.id, say([1], [0, 2], ['Shop', '3', '']), card.id)).status, 200);
  assert.deepEqual(await answer, { action: 'accept', content: { region: 'us', name: 'Shop', parts: ['api', 'jobs'], size: 3 } });
});

test('a form that is only typed, and a list too long for a card', async () => {
  const t = newTask();
  const countries = Array.from({ length: 40 }, (_, i) => `C${i}`);
  const answer = askInCall(t.id, { from: 'Demo', message: 'Where to?', schema: { properties: { note: { type: 'string', maxLength: 500 }, to: { enum: countries, description: 'A country' } }, required: ['to'] } }, wait());
  const card = openCard(t.id)!;
  assert.deepEqual([card.question, card.options, card.fields], ['Demo needs something from you', [], [{ label: 'note', placeholder: 'Optional', kind: 'long' }, { label: 'to', placeholder: 'A country' }]]);
  assert.match(((await reply(ann, t.id, fieldsReply(card.fields!, ['', 'Mars']), card.id)).body as { error: string }).error, /takes one of its own choices, for example “C0”/);
  await reply(ann, t.id, fieldsReply(card.fields!, ['one\nto: C9', 'c7']), card.id);
  assert.deepEqual(await answer, { action: 'accept', content: { note: 'one\nto: C9', to: 'C7' } });
});

test('only the owner answers: not an agent, not a teammate, and not twice', async () => {
  const t = newTask();
  const answer = askInCall(t.id, erase, wait());
  const card = openCard(t.id)!;
  const agent = { person: 'ann', actor: { kind: 'agent' as const, taskId: t.id, person: 'ann' }, via: t.id };
  for (const who of [agent, bob]) assert.equal((await reply(who as never, t.id, 'Yes, I confirm', card.id)).status, 403);
  assert.ok(openCard(t.id), 'still open, and no message of them was held for the owner');
  await reply(ann, t.id, 'No, I do not confirm', card.id);
  assert.deepEqual(await answer, { action: 'accept', content: { confirmation: 'No' } }, "the connector's own No");
  assert.equal((await reply(ann, t.id, 'Yes, I confirm', card.id)).status, 409);
});

test('without people the one person answers, their agents do not', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const answer = askInCall(t.id, { from: 'Demo', message: 'Go on?' }, wait());
  const card = openCard(t.id)!;
  assert.deepEqual(card.options.map((o) => o.label), ['Allow', 'Decline']);
  assert.equal(answerInCall({ ...LOCAL_CTX, via: t.id }, t, card, 'Allow')!.status, 403);
  assert.equal(answerInCall(LOCAL_CTX, t, card, 'Decline')!.status, 200);
  assert.deepEqual(await answer, { action: 'decline' });
});

test('the call stopped waiting: the card closes, a later yes counts for nothing, the agent hears that nobody answered', async () => {
  const t = newTask();
  const stop = new AbortController();
  const stopped = askInCall(t.id, erase, wait({ signal: stop.signal }));
  const [first] = cards(t.id);
  stop.abort();
  const end = await stopped;
  assert.equal(end.action, 'cancel');
  assert.match(end.note!, /^\[Dreamshift\] Nobody answered the question of MongoDB in this call: .*Ann did not refuse it.*make the call again/);
  assert.equal(cards(t.id)[0].closed, 'MongoDB stopped waiting: nobody answered.');
  const late = await reply(ann, t.id, 'Yes, I confirm', first.id);
  assert.equal(late.status, 409);
  assert.match((late.body as { error: string }).error, /does not wait for this answer any more/);
  assert.equal(store.getEvents(t.id).some((e) => e.kind === 'user'), false, 'the late yes reaches nobody');

  assert.equal((await askInCall(t.id, erase, wait({ waitMs: 10 }))).action, 'cancel');
  assert.equal(cards(t.id).length, 2, 'the same call asks again');
});

test('a message instead of an answer, also a pick with a note, closes the card and ends the wait', async () => {
  const t = newTask();
  const answer = askInCall(t.id, erase, wait());
  const card = openCard(t.id)!;
  for (const text of ['Yes, I confirm\n\nbut only those from 2023', '(skipped)', 'Which ones are these?']) assert.equal(saidOn(card, text), null, text);
  assert.match(closeInCall(t.id, 'Ann'), /Ann wrote this while MongoDB waited .*did not refuse it/s);
  const end = await answer;
  assert.equal(end.action, 'cancel');
  assert.match(end.note!, /they wrote a message instead/);
  assert.equal(closeInCall(t.id, 'Ann'), '', 'nothing waits');

  const archived = askInCall(t.id, erase, wait());
  store.updateTask(t.id, { status: 'archived' });
  assert.equal((await archived).action, 'cancel', 'Archive ends it too');
});

test('a restart ends the question as not answered, also for an engine that kept running and asks once more', async () => {
  const t = newTask();
  const stop = new AbortController();
  const cut = askInCall(t.id, erase, wait({ signal: stop.signal, restarting: true }));
  stop.abort();
  await cut;
  assert.ok(openCard(t.id), 'left to the next start');
  assert.equal(endAfterRestart(t.id, true), '');
  assert.equal(cards(t.id)[0].closed, 'Dreamshift restarted: nobody answered.');
  assert.match((await askInCall(t.id, erase, wait())).note!, /Dreamshift restarted while it waited/);
  assert.equal(cards(t.id).length, 1, 'no second card for the same call');
  const next = askInCall(t.id, erase, wait({ waitMs: 10 }));
  assert.ok(openCard(t.id), 'a new call asks');
  assert.match(endAfterRestart(t.id, false), /Nobody answered the question of MongoDB/, 'an engine that ended reads it when it goes on');
  await next;
});

test('a page to open: only https, as a link on the card', async () => {
  const t = newTask();
  const answer = askInCall(t.id, { from: 'Pay', message: 'Sign in first', url: 'https://pay.example.com/in?x=1' }, wait());
  assert.deepEqual(openCard(t.id)!.links, [{ label: 'Open the page', url: 'https://pay.example.com/in?x=1' }]);
  await reply(ann, t.id, 'I opened it', openCard(t.id)!.id);
  assert.deepEqual(await answer, { action: 'accept' });
  for (const url of ['http://pay.example.com', 'javascript:alert(1)']) assert.equal((await askInCall(t.id, { from: 'Pay', message: 'x', url }, wait())).action, 'cancel');
  assert.equal(openCard(t.id), undefined);
});

test("Claude Code's question belongs to the connector's only open call", () => {
  const call = (name: string, input: string, result?: string) => ({ id: name + input, at: 5, kind: 'tool' as const, name, summary: '', input, ...(result ? { result } : {}) }) as never;
  const done = call('mcp__claude_ai_Supabase__list', '{}', 'ok');
  const open = call('mcp__claude_ai_Supabase__execute_sql', '{"query":"drop table x"}');
  assert.deepEqual(openCallOf([done, open], 'claude.ai Supabase'), { tool: 'execute_sql', input: { query: 'drop table x' } });
  assert.equal(openCallOf([open, open], 'claude.ai Supabase'), undefined, 'two run');
  assert.equal(openCallOf([open], 'claude.ai Supabase', 6), undefined, 'from an earlier turn');
  assert.equal(openCallOf([call('mcp__a__b', '{"cut": "of')], 'a'), undefined, 'the input was cut');
});

// A stdio connector whose tool asks before it answers, with its process id. `both`: waits for a second call first.
const ASKS = `
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const asked = new Map(); let held = [];
const ask = (id) => { asked.set('q' + id, id); send({ id: 'q' + id, method: 'elicitation/create', params: { message: 'Sure?', requestedSchema: { type: 'object', properties: {} } } }); };
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'asks', version: '1' }, asksPeople: !!m.params.capabilities.elicitation } });
  if (m.method === 'tools/call' && m.params.arguments.gives_up) return ask(m.id), setTimeout(() => (send({ method: 'notifications/cancelled', params: { requestId: 'q' + m.id } }), send({ id: m.id, result: { content: [{ type: 'text', text: 'timed out' }] } })), 60);
  if (m.method === 'tools/call') { held.push(m.id); if (held.length < (m.params.arguments.both ? 2 : 1)) return; held.forEach(ask); held = []; return; }
  if (asked.has(m.id)) send({ id: asked.get(m.id), result: { content: [{ type: 'text', text: (m.result ? m.result.action : m.error.message) + ' ' + process.pid }] } });
});
`;

test('on a shared connection each question reaches the chat of its call, never another one', async () => {
  const asked: string[] = [];
  const cfg = { type: 'stdio', command: process.execPath, args: ['-e', ASKS] };
  for (const chat of ['a', 'b'])
    registerEngineServers(chat, {
      asks: proxyServer('asks', cfg as never, dir, { asker: { chat, ask: async (q) => (asked.push(`${chat} ${q.call?.tool} ${q.params.message}`), chat === 'a' ? { action: 'accept' } : { action: 'cancel', note: 'nobody answered' }) } }) as never,
    });
  const call = async (chat: string, args = {}) => ((await handleEngineMcp(chat, 'asks', { id: 1, method: 'tools/call', params: { name: 'drop', arguments: args } }))!.result as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
  try {
    // Two chats at once, before Dreamshift knows that this connector asks: nobody is asked.
    for (const text of await Promise.all([call('a', { both: true }), call('b', { both: true })])) assert.match(text, /could not tell which chat[\s\S]*nobody was asked\. If it was about this call, make the call again/);
    assert.deepEqual(asked, []);
    // From then on a connection each.
    const [a, b] = await Promise.all([call('a'), call('b')]);
    assert.match(a, /^accept /);
    assert.match(b, /^cancel \d+\nnobody answered$/, 'the note comes with the result');
    assert.notEqual(a.split(/\s/)[1], b.split(/\s/)[1], 'a process each');
    assert.deepEqual(asked.sort(), ['a drop Sure?', 'b drop Sure?']);
  } finally {
    dropEngineServers('a');
    dropEngineServers('b');
  }
});

test('the note that nobody answered comes with the result of a connector that gave up, sent in the same moment', async () => {
  const t = newTask();
  registerEngineServers('g', { asks: proxyServer('asks', { type: 'stdio', command: process.execPath, args: ['-e', ASKS] } as never, dir, { asker: { chat: 'g', ask: (q) => askInCall(t.id, { from: 'asks', message: q.params.message }, wait({ signal: q.signal })) } }) as never });
  try {
    const r = await handleEngineMcp('g', 'asks', { id: 1, method: 'tools/call', params: { name: 'drop', arguments: { gives_up: true } } });
    assert.match(JSON.stringify(r!.result), /timed out.*Nobody answered the question of asks/);
    assert.equal(openCard(t.id), undefined);
  } finally {
    dropEngineServers('g');
  }
});

test('a call that is cancelled stops waiting for its answer', async () => {
  let signal: AbortSignal | undefined;
  registerEngineServers('c', { asks: proxyServer('asks', { type: 'stdio', command: process.execPath, args: ['-e', ASKS] } as never, dir, { asker: { chat: 'c', ask: (q) => ((signal = q.signal), new Promise(() => {})) } }) as never });
  void handleEngineMcp('c', 'asks', { id: 1, method: 'tools/call', params: { name: 'drop', arguments: {} } });
  await until('the question', () => signal);
  assert.equal(signal!.aborted, false);
  dropEngineServers('c');
  await until('the end of the wait', () => signal!.aborted);
});

test('the note reaches a Claude Code agent also after a failed call: a connector that gives up fails its call', async () => {
  const { sessionHooks } = await import('./runner.ts');
  const { tell } = await import('./overlap.ts');
  const t = newTask();
  for (const event of ['PostToolUse', 'PostToolUseFailure'] as const) {
    tell(t.id, 'nobody answered');
    const hook = sessionHooks(store.getTask(t.id)!, true, false)?.[event]?.[0].hooks[0];
    assert.deepEqual(await hook?.({} as never, undefined, {} as never), { hookSpecificOutput: { hookEventName: event, additionalContext: 'nobody answered' } });
  }
});
