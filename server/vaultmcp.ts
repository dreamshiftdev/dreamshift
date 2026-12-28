// A task's way to its person's protected connectors (vault.ts): /vaultmcp/<task>/<connector> on the 127.0.0.1 port,
// with the task's token like /mcp/<task>. Dreamshift passes it to the session in place of the connector (runner.ts).
//
// initialize, ping and tools/list go straight to the person's gateway (it answers them without any access). A tool
// call needs an approval of this task for this connector: read-only tools a read approval, the others one with
// writing. Without one, Dreamshift asks the person (vault.ts request: a push, the sheet when the app opens) and waits
// up to 45 s; then the call goes to the gateway with the approval's access token, and is logged for the phone.
// A kit connector at "Asks you" (vault.ts `kitAccountsOf`) is served the same way; its approval's token is Dreamshift's
// own, and the gateway runs the call with the key or sign-in the kit keeps. Its sign-in sealed to the person's devices
// (connseal.ts): the approval opened it on one of them, and Dreamshift hands it to the gateway once per approval
// (POST /u/<person>/grant, loopback, never in a header or a file); a gateway that restarted since asks for it again.
import { getPerson, isMultiplayer } from './people.ts';
import { getTask } from './store.ts';
import { userName } from './settings.ts';
import type { Task } from './store.ts';
import { kitText } from './kit.ts';
import { clipDots } from '../shared/text/clip.ts';
import { checkHelperHeaders } from './mcpproxy.ts';
import { gatewayOwned } from './gatewayroute.ts';
// Sealed connectors link their requests to a key request on the person's devices (its hooks register on import).
import './connseal.ts';
import { type Account, type Cred, type Grant, type Mode, accessOf, getGrant, accountLabel, accountOfConnector, allAccountsOf, activeGrant, endForTask, leftAsks, logCall, onGrantChange, pendingGrant, request, revokeGrant, takeRestarted, waitFor } from './vault.ts';

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Tool = { name: string; annotations?: { readOnlyHint?: boolean } };

/** Below the MCP client's own call timeout (about 60 s): past it the agent gets the waiting message, not a timeout. */
const WAIT_MS = 45_000;
/** The person's gateway key, from their kit (run as them), kept for 10 minutes. */
const keys = new Map<string, { key: string; at: number }>();
/** Tests: a person's gateway key without the kit (it runs as that person). */
export const _gatewayKey = (personId: string, key: string) => keys.set(personId, { key, at: Date.now() });
/** The tool lists the gateway gave, per person and connector: which tools only read. */
const toolLists = new Map<string, Tool[]>();

/** The person a task's protected connectors belong to ('' single-user). */
export const vaultPersonOf = (taskId: string) => (isMultiplayer() ? (getTask(taskId)?.owner ?? '') : '');

/** The connectors that ask first a task's session gets: the person's protected accounts that have one and are not at
 *  "Never for agents", and their kit connectors at "Asks you" (vault.ts kitAccountsOf). */
export function protectedConnectors(person: string): { name: string; account: Account }[] {
  return allAccountsOf(person)
    .filter((a) => a.connector && !a.off)
    .map((a) => ({ name: a.connector!, account: a }));
}

/** One protected connector a task may ask for: `name` is its MCP server name in the session (the connector itself
 *  for the owner's, `<connector>_<person>` for a teammate's: connector names never hold `_`, so it cannot clash), `person` whose account it is (and whose phone approves). */
export type TaskVault = { name: string; connector: string; person: string; account: Account };

/** The people whose protected connectors a task may ask for: its owner, and for a Bot its manager and team. Each
 *  approval still goes to the phone of the person whose account it is; nothing is copied to the owner. */
export function vaultPeople(task: Pick<Task, 'owner' | 'bot'> | undefined): string[] {
  if (!isMultiplayer() || !task?.owner) return [''];
  const out = [task.owner, ...(task.bot?.manager ? [task.bot.manager] : []), ...(task.bot?.team ?? [])];
  return [...new Set(out)].filter((p) => p === task.owner || getPerson(p));
}

/** Every protected connector a task's session gets, the owner's first. */
export function taskVaults(task: Pick<Task, 'owner' | 'bot'> | undefined): TaskVault[] {
  const owner = isMultiplayer() ? (task?.owner ?? '') : '';
  const out: TaskVault[] = [];
  const taken = new Set<string>();
  for (const person of vaultPeople(task)) {
    for (const c of protectedConnectors(person)) {
      const name = person === owner ? c.name : `${c.name}_${person}`.slice(0, 60);
      if (taken.has(name)) continue;
      taken.add(name);
      out.push({ name, connector: c.name, person, account: c.account });
    }
  }
  return out;
}

/** The title a request shows on the phone and in the push. A teammate's account: the server says whose Bot asks (the
 *  agent writes the task title and the reason, so it must not be able to pass for the account's own task). */
export function requestTitle(task: Pick<Task, 'owner' | 'title'>, person: string): string {
  if (!isMultiplayer() || !task.owner || person === task.owner) return task.title;
  return `${getPerson(task.owner)?.name ?? task.owner}'s Bot · ${task.title}`;
}

/** Ends the task's requests and accesses for accounts it may no longer use (someone left the Bot's team). */
export function dropStaleGrants(task: Pick<Task, 'id' | 'owner' | 'bot'>): number {
  const ok = new Set(taskVaults(task).map((v) => `${v.person}/${v.account.id}`));
  return endForTask(task.id, (person, account) => ok.has(`${person}/${account}`));
}

/** A task's protected connector by its server name, its connector name (the owner's first) or its email address. */
export function findTaskVault(task: Pick<Task, 'owner' | 'bot'> | undefined, ref: string): TaskVault | undefined {
  const r = ref.trim().toLowerCase();
  const all = taskVaults(task);
  return all.find((v) => v.name === r) ?? all.find((v) => v.connector === r) ?? all.find((v) => !!v.account.email && v.account.email === r);
}

async function gatewayKey(personId: string, connector: string, port?: number): Promise<string> {
  // The key goes only to the person's own gateway (root's systemd socket or their Linux user), never to another user
  // who took the port while it restarted (gatewayroute.ts gatewayOwned).
  if (port !== undefined && !gatewayOwned(port, getPerson(personId)?.linuxUser)) throw new Error('The connector gateway does not answer.');
  const hit = keys.get(personId);
  if (hit && Date.now() - hit.at < 600_000) return hit.key;
  const person = getPerson(personId);
  if (!person) throw new Error('No such person.');
  const out = await kitText(person, ['headers', connector, '--gateway']);
  const auth = checkHelperHeaders(connector, JSON.parse(out)).Authorization;
  if (!auth) throw new Error('No gateway key for this person.');
  keys.set(personId, { key: auth, at: Date.now() });
  return auth;
}

/** The approvals whose credential the gateway has (by gateway port and grant): handed over once. */
const handed = new Set<string>();
/** The gateway's answer to a call of a sealed connector whose credential it has not got (kit/lib/gateway.mjs). */
const CRED_MISSING = -32050;
/** Its answer when the access token the approving device minted ends within two minutes (gateway.mjs MINT_NEEDED). */
const MINT_NEEDED = -32051;

async function handCred(personId: string, port: number, connector: string, grant: { id: string; token: string; until: number; cred: Cred }) {
  const r = await fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(personId)}/grant`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: await gatewayKey(personId, connector, port) }, body: JSON.stringify({ id: grant.id, token: grant.token, name: connector, cred: grant.cred, until: grant.until }), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`The gateway did not take the sign-in (${r.status}).`);
  handed.add(`${port}/${grant.id}`);
}

/** The gateway drops an approval's credential and the approval's own server now, not at its planned end. */
function dropAt(person: string, port: number, account: string, grantId: string) {
  void gatewayKey(person, account.replace(/^kit_/, ''), port)
    .then((authorization) => fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(person)}/grant`, { method: 'POST', headers: { 'content-type': 'application/json', authorization }, body: JSON.stringify({ id: grantId, drop: true }), signal: AbortSignal.timeout(10_000) }))
    .catch(() => {});
}
onGrantChange((g) => {
  if (g.state === 'active' || g.state === 'pending') return;
  for (const k of handed) {
    if (!k.endsWith(`/${g.id}`)) continue;
    handed.delete(k);
    dropAt(g.person, Number(k.slice(0, k.indexOf('/'))), g.account, g.id);
  }
});
// After a restart: the approvals that ended with it may still be held by the gateway.
setTimeout(() => {
  for (const g of takeRestarted()) {
    const port = getPerson(g.person)?.gateway.port;
    if (port) dropAt(g.person, port, g.account, g.id);
  }
}, 20_000).unref();

/** Primes the gateway's kept answers of a connector before its sign-in is sealed (connseal.ts): initialize and the tool
 *  list, while it can still answer them itself. */
export async function primeTools(personId: string, connector: string): Promise<void> {
  await toGateway(personId, connector, { jsonrpc: '2.0', id: 'prime-init', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'taskdesk', version: '1' } } });
  const r = await toGateway(personId, connector, { jsonrpc: '2.0', id: 'prime-list', method: 'tools/list' });
  const tools = (r.result as { tools?: Tool[] } | undefined)?.tools;
  if (tools) toolLists.set(`${personId}/${connector}`, tools);
}

async function toGateway(personId: string, connector: string, msg: Msg, grant?: { id: string; token: string; mode: Mode; until: number; scope?: string; cred?: Cred }): Promise<Msg & { result?: unknown; error?: unknown }> {
  const person = getPerson(personId);
  if (!person) throw new Error('No such person.');
  if (grant?.cred && !handed.has(`${person.gateway.port}/${grant.id}`)) await handCred(personId, person.gateway.port, connector, grant as typeof grant & { cred: Cred });
  const first = await gatewayCall(personId, person.gateway.port, connector, msg, grant);
  const code = (first.error as { code?: number } | undefined)?.code;
  // The gateway restarted since the hand-over: once more with the credential.
  if (grant?.cred && code === CRED_MISSING) {
    await handCred(personId, person.gateway.port, connector, grant as typeof grant & { cred: Cred });
    return gatewayCall(personId, person.gateway.port, connector, msg, grant);
  }
  // The access token the device minted ends: that device refreshes again (connseal.ts remintFor), then once more.
  if (grant?.cred && code === MINT_NEEDED) {
    const g = getGrant(grant.id);
    const { remintFor } = await import('./connseal.ts');
    if (!g || !(await remintFor(g))) return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: `${connector}: the access ran out and the device that approved it did not refresh it. Call the tool again: Dreamshift asks for a new approval.` } } as Msg;
    const now = accessOf(grant.id);
    if (!now?.cred) return first;
    const next = { ...grant, cred: now.cred };
    await handCred(personId, person.gateway.port, connector, next as typeof next & { cred: Cred });
    return gatewayCall(personId, person.gateway.port, connector, msg, next);
  }
  return first;
}

async function gatewayCall(personId: string, port: number, connector: string, msg: Msg, grant?: { id: string; token: string; mode: Mode; until: number; scope?: string }): Promise<Msg & { result?: unknown; error?: unknown }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: await gatewayKey(personId, connector, port) };
  if (grant) {
    headers['x-taskdesk-grant'] = grant.id;
    headers['x-taskdesk-grant-token'] = grant.token;
    headers['x-taskdesk-grant-mode'] = grant.mode;
    headers['x-taskdesk-grant-expires'] = String(grant.until);
    if (grant.scope) headers['x-taskdesk-grant-scopes'] = grant.scope;
  }
  const r = await fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(personId)}/mcp/${encodeURIComponent(connector)}`, { method: 'POST', headers, body: JSON.stringify(msg), signal: AbortSignal.timeout(15 * 60_000) });
  if (r.status === 403) keys.delete(personId);
  const text = await r.text();
  try {
    return parseAnswer(text, msg.id) as Msg;
  } catch {
    return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: `gateway ${r.status}` } } as Msg;
  }
}

/** The gateway's answer: JSON, or (a remote connector) an event stream whose data line answers this id. */
export function parseAnswer(text: string, id: Msg['id']): unknown {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(t);
  const datas = t
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => {
      try {
        return JSON.parse(l.slice(5).trim()) as Msg;
      } catch {
        return null;
      }
    })
    .filter((m): m is Msg => !!m);
  const hit = datas.find((m) => m.id === id && !m.method) ?? datas.find((m) => !m.method);
  if (!hit) throw new Error('no answer');
  return hit;
}

const toolError = (id: Msg['id'], text: string) => ({ jsonrpc: '2.0', id: id ?? null, result: { content: [{ type: 'text', text }], isError: true } });

type Said = { who: string; connector: string; reach: string; until: string; email: string; error: string };
const CLOSED = 'so this request closed without a decision (not a denial)';
/** One text per state and end reason of a request, for both ways the agent hears of it: the result of the call that
 *  waits (a tool call here, `protected_access`) and, when nobody waits, one message (`onGrantChange` in tools.ts;
 *  `tell`). An access that ran its course, a chat that closed and a request a newer one replaced tell nobody. */
const SAYS: Record<string, { tell?: true; text: (s: Said) => string }> = {
  pending: { text: (s) => `${s.connector} asks ${s.who} first: waiting for the approval (${s.reach}) on ${s.who}'s phone or computer. End your turn now with one short line saying so; Dreamshift sends you a message when ${s.who} decides, then call the tool again.` },
  active: { tell: true, text: (s) => `${s.who} approved ${s.reach} access to ${s.connector} until ${s.until}. Call its tools now.` },
  denied: { tell: true, text: (s) => `${s.who} denied access to ${s.connector}. Accept it; do not try another way to reach ${s.email || 'it'}.` },
  error: { tell: true, text: (s) => `${s.who} approved access to ${s.connector}, but the access could not be made: ${s.error} This is not a denial: call its tool again to ask again.` },
  level: { tell: true, text: (s) => `${s.who} changed the level of ${s.connector}, ${CLOSED}. Call its tool again if you still need it; if it is gone or turned off, this chat can no longer use it.` },
  off: { tell: true, text: (s) => `${s.who} set ${s.connector} to "Never for agents", ${CLOSED}. This chat cannot use ${s.connector}.` },
  team: { tell: true, text: (s) => `${s.who} is no longer on this Bot's team, ${CLOSED}. This chat cannot use ${s.connector}.` },
  moved: { tell: true, text: (s) => `${s.who} signed ${s.connector} in again on the server, ${CLOSED}. Call its tool again to ask again.` },
  replaced: { text: (s) => `This request for ${s.connector} closed: the chat has too many open requests. Call its tool again if you still need it.` },
  task: { text: (s) => `This request for ${s.connector} closed with the chat.` },
  over: { text: (s) => `The access to ${s.connector} is over. Call the tool again to ask anew.` },
};

/** What the agent reads about a request as it stands, and whether it is told when no call waits for it. The person is
 *  the one whose connector it is (their device approves); '' is the one person of a single-user install. */
export function grantText(g: Grant, connector: string, opts: { email?: string; until?: string } = {}): { text: string; tell: boolean } {
  const key = g.state === 'ended' ? (g.endedBy === 'error' ? 'error' : 'over') : g.state === 'expired' ? (g.endedBy ?? 'task') : g.state;
  const say = SAYS[key] ?? SAYS.over;
  const who = g.person ? (getPerson(g.person)?.name ?? g.person) : userName();
  const error = (g.error?.trim() || 'unknown error').replace(/[^.!?]$/, '$&.');
  return { text: say.text({ who, connector, reach: g.mode === 'write' ? 'read and write' : 'read only', until: opts.until ?? '', email: opts.email ?? '', error }), tell: !!say.tell };
}

/** Google tools whose scopes only an approval with writing carries (Apps Script, Gmail settings: SCOPES in vault.ts),
 *  also when the tool itself only reads: a read approval's token never has them. */
const GOOGLE_WRITE_SCOPED = /script|gmail_filter/;

/** The approval a tool call needs: read for read-only tools, except those whose scopes come only with writing. */
export function toolMode(account: Pick<Account, 'provider'>, tool: string, readOnly: boolean): Mode {
  if (!readOnly) return 'write';
  return account.provider === 'google' && GOOGLE_WRITE_SCOPED.test(tool) ? 'write' : 'read';
}

/** A short, readable line of a tool call for the person's phone: its name and its first arguments. */
export function callSummary(tool: string, args: unknown): string {
  const parts = Object.entries((args && typeof args === 'object' ? args : {}) as Record<string, unknown>)
    .filter(([k]) => !/^user_google_email$|^account$/.test(k))
    .slice(0, 3)
    // Short enough for a Touch ID sheet or a notification: a list says how many, a long value is cut.
    .map(([k, v]) => `${k}: ${Array.isArray(v) && v.length > 1 ? `${v.length} items` : typeof v === 'string' ? clipDots(v, 40) : clipDots(JSON.stringify(v) ?? '', 40)}`);
  return `${tool}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/** One JSON-RPC message of a task's session to one of its person's protected connectors. */
export async function handleVaultMcp(taskId: string, connector: string, msg: Msg): Promise<unknown | null> {
  if (msg.id === undefined || msg.id === null) return null;
  const task = getTask(taskId);
  if (!task) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown chat' } };
  const v = taskVaults(task).find((x) => x.name === connector);
  const account = v && accountOfConnector(v.person, v.connector);
  if (!v || !account) {
    // The chat's own kit connector that a level change took out of "Asks you" while it asked or had an access: it goes
    // by its new level, like in the chat's next turn (at "Never for agents" the gateway refuses, with the id of this call).
    const owner = vaultPersonOf(taskId);
    if (leftAsks(taskId, owner, connector)) {
      try {
        return { ...(await toGateway(owner, connector, msg)), id: msg.id };
      } catch (e) {
        return { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: (e as Error).message } };
      }
    }
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `${connector} is not a connector of this chat that asks you` } };
  }
  const personId = v.person;
  connector = v.connector;
  const listKey = `${personId}/${connector}`;
  try {
    if (msg.method !== 'tools/call') {
      const r = await toGateway(personId, connector, msg);
      const tools = (r.result as { tools?: Tool[] } | undefined)?.tools;
      if (msg.method === 'tools/list' && tools) toolLists.set(listKey, tools);
      return r;
    }
    const tool = String(msg.params?.name ?? '');
    let list = toolLists.get(listKey);
    if (!list) {
      const r = await toGateway(personId, connector, { jsonrpc: '2.0', id: 'list', method: 'tools/list' });
      list = (r.result as { tools?: Tool[] } | undefined)?.tools ?? [];
      toolLists.set(listKey, list);
    }
    const mode = toolMode(account, tool, list.find((t) => t.name === tool)?.annotations?.readOnlyHint === true);
    if (mode === 'write' && !account.write) {
      return toolError(msg.id, `${tool} changes data in ${accountLabel(account)}, which may only be read (writing was not allowed when it was added on the phone). Use read-only tools, or ask the person to add the account again on the phone with writing on.`);
    }
    let g: Grant | undefined = activeGrant(taskId, account.id, mode, personId);
    if (!g) {
      // Ask (unless this task asked already: parallel calls share that one request), then wait for the answer.
      const open = pendingGrant(taskId, account.id, mode, personId) ?? request({ person: personId, taskId, taskTitle: requestTitle(task, personId), account, mode, reason: callSummary(tool, msg.params?.arguments), minutes: 30 });
      const after = (await waitFor(open.id, WAIT_MS)) ?? open;
      if (after.state !== 'active') return toolError(msg.id, grantText(after, connector, { email: account.email }).text);
      g = after;
    }
    const access = accessOf(g.id);
    if (!access) return toolError(msg.id, SAYS.over.text({ who: '', connector, reach: '', until: '', email: '', error: '' }));
    const r = await toGateway(personId, connector, msg, { id: g.id, token: access.token, mode: g.mode, until: access.until, scope: access.scope, cred: access.cred });
    const result = r.result as { isError?: boolean; content?: { text?: string }[] } | undefined;
    const err = r.error as { message?: string } | undefined;
    const text = err?.message ?? (result?.isError ? (result.content?.[0]?.text ?? '') : '');
    logCall(g.id, { tool: callSummary(tool, msg.params?.arguments), status: err || result?.isError ? 'error' : 'ok', ...(text ? { detail: text } : {}) });
    // The provider refused the access (revoked, ran out): this approval is over.
    // A kit connector's 401 is about the kit's own key or sign-in, not the approval: that stays.
    if (account.kind !== 'connector' && /\b401\b|invalid_grant|unauthenticated|invalid credentials|token (has )?expired/i.test(text)) revokeGrant(g.id);
    return r;
  } catch (e) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: (e as Error).message } };
  }
}

/** For the agent's own `protected_access`: an approval asked ahead, with a reason. */
export function askAhead(taskId: string, connectorOrEmail: string, reason: string, opts: { write?: boolean; minutes?: number }) {
  const task = getTask(taskId);
  if (!task) throw new Error('No such chat.');
  const v = findTaskVault(task, connectorOrEmail);
  if (!v) throw new Error(`"${connectorOrEmail}" is not a connector of this chat that asks you. Those that ask you: ${taskVaults(task).map((c) => (c.account.kind === 'connector' ? c.name : `${c.name} (${c.account.email})`)).join(', ') || 'none'}.`);
  const { account, person: personId } = v;
  const mode: Mode = opts.write ? 'write' : 'read';
  const have = activeGrant(taskId, account.id, mode, personId);
  if (have) return { grant: have, account, vault: v, already: true };
  const g = pendingGrant(taskId, account.id, mode, personId) ?? request({ person: personId, taskId, taskTitle: requestTitle(task, personId), account, mode, reason, minutes: opts.minutes });
  return { grant: g, account, vault: v, already: false };
}
