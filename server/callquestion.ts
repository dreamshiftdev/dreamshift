// A question in the middle of a tool call (MCP elicitation), on the question card every chat already has: "MongoDB: this
// deletes 1,200 documents. Yes / No". One way for whoever asks: a connector on Claude Code's own connection (`onElicitation`
// in runner.ts), on a shared one (mcpproxy.ts) or behind the kit's gateway, and an engine that passes a question on (Codex
// `mcpServer/elicitation/request`, ACP `elicitation/create` send the same message and form).
//
// The call waits, so the answer goes to the call and not to the agent, and only the chat's owner gives it (the connector
// works with their login). Nothing is kept for later: once the call stopped waiting, the card closes and the caller gets a
// `note` for the agent that nobody answered. The agent may then make the call again, which asks again.
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { byAgent, type Ctx } from './ctx.ts';
import { isMultiplayer } from './people.ts';
import { userName } from './settings.ts';
import { addEvent, getEvents, getTask, onChange, patchEvent, updateTask, type CardField, type ChatEvent, type Task } from './store.ts';
import { clip, clipDots } from '../shared/text/clip.ts';
import { readFieldsReply } from '../web/cardparts.ts';
import { readAnswer } from '../web/dock.ts';
import { pagesOf, readAnswerText } from '../web/multiask.ts';

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
type Value = string | number | boolean | string[];
/** What is asked. `from`: who asks, as the person knows it; `call`: the tool call it came in, when known. */
export type CallQuestion = { from: string; message: string; schema?: unknown; url?: string; call?: { tool: string; input: unknown } };
export type CallAnswer = { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, Value>; /** for the agent, when nobody answered */ note?: string };
/** `signal`: nobody waits for the answer any more. `restarting`: the service stops, so the next one ends the question. */
export type Waiting = { signal: AbortSignal; restarting?: () => boolean; waitMs?: number };

/** Under the 30 minutes a call may take (mcpproxy.ts CALL_TIMEOUT) and the turn's silence watchdog. */
const WAIT_MS = 25 * 60_000;
/** More choices than this are typed, not listed. */
const MAX_CHOICES = 30;
const DECLINE = 'Decline';

// ---------- the form (pure) ----------

type Prop = Record<string, unknown>;
type Choice = { label: string; value: string | number | boolean };
type FormField = { name: string; title: string; required: boolean; prop: Prop; choices: Choice[] | null; many: boolean };

/** A connector's words as one line of a card. An answer names its fields as "label: value" (web/cardparts.ts), so a label
 *  holds no ": " itself, and several picks of a page are joined with "; " (web/multiask.ts). */
const line = (v: unknown, n: number) => clipDots(String(v ?? '').replace(/\s+/g, ' ').replace(/:(?=\s|$)/g, '').replace(/;/g, ',').trim(), n);

function choicesOf(p: Prop): Choice[] | null {
  if (p.type === 'boolean') return [{ label: 'Yes', value: true }, { label: 'No', value: false }];
  const titled = (p.oneOf ?? p.anyOf) as { const?: unknown; title?: unknown }[] | undefined;
  const names = Array.isArray(p.enumNames) ? p.enumNames : [];
  const all = Array.isArray(titled) ? titled.map((o) => ({ value: o?.const, label: o?.title })) : Array.isArray(p.enum) ? p.enum.map((value, i) => ({ value, label: names[i] })) : null;
  if (!all?.length) return null;
  const seen = new Set<string>();
  return all.flatMap(({ value, label }) => {
    if (!['string', 'number', 'boolean'].includes(typeof value)) return [];
    let text = line(label || value, 120) || '…';
    // Two choices with one name: the answer must tell them apart.
    for (let n = 2; seen.has(text); n++) text = `${line(label || value, 110)} (${n})`;
    seen.add(text);
    return [{ label: text, value: value as Choice['value'] }];
  });
}

/** The form's fields, or what a card cannot ask (only flat forms are allowed by MCP). */
export function formOf(schema: unknown): FormField[] | { cannot: string } {
  const s = (schema ?? {}) as { properties?: Record<string, Prop>; required?: string[] };
  const out: FormField[] = [];
  for (const [name, prop] of Object.entries(s.properties ?? {})) {
    const p = prop ?? {};
    const required = !!s.required?.includes(name);
    const many = p.type === 'array';
    const all = choicesOf(many ? ((p.items as Prop | undefined) ?? {}) : p);
    const choices = all && (many || all.length <= MAX_CHOICES) ? all : null;
    let title = line(p.title || (choices && p.description) || name, 200) || line(name, 200) || '…';
    for (let n = 2; out.some((f) => f.title === title); n++) title = `${line(p.title || name, 190)} (${n})`;
    if ((many && !choices) || p.type === 'object') {
      if (required) return { cannot: title };
      continue;
    }
    out.push({ name, title, required, prop: p, choices, many });
  }
  return out;
}

const FORMATS = ['email', 'uri', 'date', 'date-time'];
const HINTS: Record<string, string> = { email: 'name@example.com', uri: 'https://…', date: '2027-01-31', 'date-time': '2027-01-31T09:00:00Z' };
const ajv = new AjvJsonSchemaValidator();

/** The value of a typed field, or what is wrong with it. A choice too many for a list is typed by its name. */
function typedValue(f: FormField, text: string): { value: Value } | { error: string } {
  const { prop } = f;
  const list = f.prop.enum ?? f.prop.oneOf ?? f.prop.anyOf ? choicesOf(prop) : null;
  if (list) {
    const c = list.find((x) => x.label.toLowerCase() === text.toLowerCase() || String(x.value).toLowerCase() === text.toLowerCase());
    return c ? { value: c.value } : { error: `“${f.title}” takes one of its own choices, for example “${list[0].label}”.` };
  }
  const number = prop.type === 'number' || prop.type === 'integer';
  const value = number ? Number(text) : text;
  if (number && !Number.isFinite(value)) return { error: `“${f.title}” takes a number.` };
  const rules: Record<string, unknown> = { type: number ? prop.type : 'string' };
  for (const k of number ? ['minimum', 'maximum'] : ['minLength', 'maxLength']) if (typeof prop[k] === 'number') rules[k] = prop[k];
  if (!number && FORMATS.includes(String(prop.format))) rules.format = prop.format;
  const ok = ajv.getValidator<Value>(rules as never)(value);
  return ok.valid ? { value } : { error: `“${f.title}” ${(ok.errorMessage ?? 'is not valid').replace(/^data /, '').replace('must NOT', 'must not').split(', data ')[0]}.` };
}

const fieldOf = (f: FormField): CardField => {
  const { prop } = f;
  const hint = line(prop.description || HINTS[String(prop.format)] || '', 160);
  const placeholder = [f.required ? '' : 'Optional', hint].filter(Boolean).join(' · ');
  const value = ['string', 'number', 'boolean'].includes(typeof prop.default) ? String(prop.default) : '';
  return { label: f.title, ...(placeholder ? { placeholder } : {}), ...(value ? { value } : {}), ...(Number(prop.maxLength) > 200 ? { kind: 'long' as const } : {}) };
};

// ---------- the question as a card (pure) ----------

type CardParts = Pick<AskEv, 'question' | 'context' | 'options' | 'multi' | 'more' | 'fields' | 'links'>;

/** What the person reads: the asker's own words and the call they are about, with its input. */
function contextOf(q: CallQuestion): string {
  const input = q.call && JSON.stringify(q.call.input ?? {}, null, 1).replace(/`{3,}/g, "'''");
  const cut = input && input.length > 2000 ? `${clip(input, 2000)}\n… (${input.length - 2000} more characters)` : input;
  return [clipDots(q.message.trim(), 3000), cut && cut !== '{}' ? `\`\`\`json\n${cut}\n\`\`\`` : ''].filter(Boolean).join('\n\n');
}

/** The question card: the form's choices as options (several: a page each), what must be typed as the card's fields. A form
 *  without either is a plain "Allow / Decline"; a page to open is a link with the same two. */
export function cardOf(q: CallQuestion, form: FormField[]): CardParts {
  const from = line(q.from, 80);
  const context = contextOf(q);
  if (q.url) return { question: `${from} asks you to open a page`, context, options: [{ label: 'I opened it' }, { label: DECLINE }], links: [{ label: 'Open the page', url: q.url }] };
  const [first, ...more] = form.filter((f) => f.choices);
  const typed = form.filter((f) => !f.choices);
  const plain = q.call ? `Go on with \`${q.call.tool}\` in ${from}?` : `${from} asks before it goes on`;
  const options = (f: FormField) => f.choices!.map((c) => ({ label: c.label }));
  const fields = typed.length ? { fields: typed.map(fieldOf) } : {};
  if (!first) return { question: typed.length ? `${from} needs something from you` : plain, context, options: typed.length ? [] : [{ label: 'Allow' }, { label: DECLINE }], ...fields, links: [] };
  const yesNo = first.choices!.length === 2 && /^(no|cancel|decline|deny|reject|abort)\b/i.test(first.choices![1].label);
  return {
    // The title of a single yes or no only repeats the asker's message.
    question: yesNo && form.length === 1 ? plain : `${from}: ${first.title}`,
    context,
    options: options(first),
    ...(first.many ? { multi: true } : {}),
    ...(more.length ? { more: more.map((f) => ({ question: f.title, options: options(f), ...(f.many ? { multi: true } : {}) })) } : {}),
    ...fields,
    links: [],
  };
}

type Said = { typed: string[]; picks: number[][] };

/** What a message says when it answers this card and nothing else: the typed values and the picks per page. Null for any
 *  other text (a note with a pick, Skip, a question): that is a message to the agent. */
export function saidOn(card: Pick<AskEv, 'question' | 'options' | 'multi' | 'more' | 'fields'>, text: string): Said | null {
  const { values: typed, rest } = readFieldsReply(card.fields ?? [], text.trim());
  if (card.more?.length) {
    const picks = readAnswerText(pagesOf(card), rest);
    return picks && { typed, picks };
  }
  if (!card.options.length) return card.fields?.length && !rest && typed.some(Boolean) ? { typed, picks: [] } : null;
  const { picked, note } = readAnswer(card.options, rest);
  return picked.length && !note && (card.multi || picked.length === 1) ? { typed, picks: [picked] } : null;
}

/** The answer the asker gets, or what the person must correct first. */
export function answerOf(q: CallQuestion, form: FormField[], said: Said): CallAnswer | { error: string } {
  if (!form.length) return { action: said.picks[0]?.[0] === 0 ? 'accept' : 'decline' };
  const content: Record<string, Value> = {};
  let page = 0;
  let row = 0;
  for (const f of form) {
    if (f.choices) {
      const values = (said.picks[page++] ?? []).map((i) => f.choices![i].value);
      if (values.length) content[f.name] = f.many ? values.map(String) : values[0];
      else if (f.required) return { error: `“${f.title}” needs an answer.` };
      continue;
    }
    const text = (said.typed[row++] ?? '').trim();
    if (!text) {
      if (f.required) return { error: `“${f.title}” needs an answer.` };
      continue;
    }
    const v = typedValue(f, text);
    if ('error' in v) return v;
    content[f.name] = v.value;
  }
  return { action: 'accept', content };
}

// ---------- waiting and answering ----------

type Waiter = { q: CallQuestion; form: FormField[]; end: (a: CallAnswer | null) => void };
/** The calls that wait now, by their card. */
const waiting = new Map<string, Waiter>();
/** Questions a restart ended while their engine went on, by chat: the engine asks them once more when it is attached
 *  again (runner.ts reattach) and gets their end then. */
const cut = new Map<string, Set<string>>();

const isOpen = (e: AskEv) => !e.answered && !e.closed && !e.hidden;
const sameKey = (c: Pick<AskEv, 'question' | 'context'>) => `${c.question}\n${c.context ?? ''}`;

const unanswered = (taskId: string, from: string, why: string): string => {
  const who = userName(getTask(taskId)?.owner);
  return `[Dreamshift] Nobody answered the question of ${from} in this call: ${why}. ${who} did not refuse it. If it is still needed, make the call again: that asks them again. When nobody answers then either, end your turn and say what waits.`;
};

/** The notes for the agent after a call's own result: the connector only knows that it got no yes. */
export function withNotes(result: unknown, notes: string[]): { content: unknown[]; [k: string]: unknown } {
  const r = (result ?? {}) as { content?: unknown };
  return { ...r, content: [...(Array.isArray(r.content) ? r.content : []), ...notes.map((text) => ({ type: 'text', text }))] };
}

/** Asks the chat's owner on a question card and waits. Always answers: `cancel` with a `note` when nobody did. */
export async function askInCall(taskId: string, q: CallQuestion, w: Waiting): Promise<CallAnswer> {
  if (!getTask(taskId)) return { action: 'cancel' };
  const none = (why: string): CallAnswer => ({ action: 'cancel', note: unanswered(taskId, q.from, why) });
  const stopped = 'the call stopped waiting for an answer';
  if (w.signal.aborted) return none(stopped);
  if (q.url && !/^https:\/\/[^\s()<>]+$/i.test(q.url)) return none('it wants to open a page without a safe https address, which Dreamshift does not show');
  const form = q.url ? [] : formOf(q.schema);
  if ('cannot' in form) return none(`Dreamshift cannot show its form (“${form.cannot}”)`);
  const parts = cardOf(q, form);
  if (cut.get(taskId)?.delete(sameKey(parts))) return none('Dreamshift restarted while it waited');

  const card = addEvent(taskId, { kind: 'ask', ...parts, commands: [], inCall: q.from });
  let timer: NodeJS.Timeout | undefined;
  let off = () => {};
  const over = () => waiting.get(card.id)?.end(null);
  const answer = await new Promise<CallAnswer | null>((end) => {
    waiting.set(card.id, { q, form, end });
    timer = setTimeout(over, w.waitMs ?? WAIT_MS);
    w.signal.addEventListener('abort', over, { once: true });
    // Whatever else closes the card ends the question too: a message instead of an answer, Archive, a rewind.
    off = onChange((m) => {
      const { event: e, task: t } = m as { event?: ChatEvent; task?: Task };
      if ((e?.id === card.id && e.kind === 'ask' && !isOpen(e)) || (t?.id === taskId && t.status === 'archived')) over();
    });
  });
  waiting.delete(card.id);
  clearTimeout(timer);
  w.signal.removeEventListener('abort', over);
  off();
  if (answer) return answer;
  const left = getEvents(taskId).find((e): e is AskEv => e.id === card.id && e.kind === 'ask');
  if (left?.answered && !left.closed) return none('they wrote a message instead, which you get as well');
  if (!left || !isOpen(left)) return none('the card was closed');
  if (!w.restarting?.()) patchEvent(taskId, card.id, { answered: true, closed: `${q.from} stopped waiting: nobody answered.` });
  return none(stopped);
}

const openInCall = (taskId: string) => getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && !!e.inCall && isOpen(e));

/** The person wrote a message instead of an answer: it closes the card like any question card and the call gets no answer.
 *  Returns what the agent reads with the message ('' when no call waits). */
export function closeInCall(taskId: string, who: string): string {
  const card = openInCall(taskId).at(-1);
  if (!card) return '';
  patchEvent(taskId, card.id, { answered: true });
  return `\n\n[Dreamshift: ${who} wrote this while ${card.inCall} waited for an answer to "${card.question}". That card is closed and the call got no answer; ${who} did not refuse it. Act on the message first; make the call again only when it still fits.]`;
}

/** The call a connector's question belongs to when Claude Code holds the connection and does not say: the only call of
 *  that connector that runs since the turn began. None with several, or when its input is not kept whole. */
export function openCallOf(events: readonly ChatEvent[], server: string, since = 0): CallQuestion['call'] {
  const prefix = `mcp__${server.replace(/[^\w-]/g, '_')}__`;
  const open = events.filter((e): e is Extract<ChatEvent, { kind: 'tool' }> => e.kind === 'tool' && !e.hidden && e.at >= since && e.result === undefined && e.isError === undefined && e.name.startsWith(prefix));
  if (open.length !== 1) return undefined;
  try {
    return { tool: open[0].name.slice(prefix.length), input: JSON.parse(open[0].input) };
  } catch {
    return undefined;
  }
}

/** The reply route: a message on a call's card. Null when it is no answer but a message to the agent (which closes the
 *  card like any other). */
export function answerInCall(ctx: Ctx, task: Task, card: AskEv, text: string): { status: number; body: unknown } | null {
  const said = saidOn(card, text);
  if (!said) return null;
  if (byAgent(ctx)) return { status: 403, body: { error: `Only a person answers ${card.inCall}, by their own click.` } };
  if (isMultiplayer() && task.owner && ctx.person !== task.owner) return { status: 403, body: { error: `Only ${userName(task.owner)} answers this: ${card.inCall} works with their login.` } };
  const w = waiting.get(card.id);
  if (!isOpen(card) || !w) return { status: 409, body: { error: card.closed ? `${card.inCall} does not wait for this answer any more.` : 'This card was already answered.' } };
  const answer = answerOf(w.q, w.form, said);
  if ('error' in answer) return { status: 400, body: answer };
  // First, so that the card's own change does not end the question as unanswered.
  waiting.delete(card.id);
  patchEvent(task.id, card.id, { answered: true });
  // The person's answer in the chat, as after every card; the agent reads what came of it in the call's result.
  addEvent(task.id, { kind: 'user', text, by: 'person', mode: 'continue', ...(isMultiplayer() && ctx.person ? { person: ctx.person } : {}) });
  if (task.remindAt) updateTask(task.id, { remindAt: null });
  w.end(answer);
  return { status: 200, body: { ok: true } };
}

/** After a restart no call waits any more: its cards end as not answered. Returns the note for the agent ('' without one).
 *  `attached`: the engine kept running and asks once more, so the note goes with that answer. */
export function endAfterRestart(taskId: string, attached: boolean): string {
  const open = openInCall(taskId);
  for (const e of open) patchEvent(taskId, e.id, { answered: true, closed: 'Dreamshift restarted: nobody answered.' });
  if (open.length && attached) cut.set(taskId, new Set(open.map(sameKey)));
  return attached ? '' : open.map((e) => `\n\n${unanswered(taskId, e.inCall!, 'Dreamshift restarted while it waited')}`).join('');
}
