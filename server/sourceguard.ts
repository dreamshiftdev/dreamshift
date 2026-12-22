// The source guard (TASKDESK_SOURCE_GUARD=on, docs/security-model.md "Source guard"): once a chat has read content other
// people can write (a web page, a mail, a webhook), a connector call may only send to email addresses the person named.
// A prompt injection can make the agent want another recipient, but it cannot write the person's messages. Tests:
// sourceguard.test.ts.
import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import { unwrapCallTool } from '../kit/lib/pretool.mjs';
import { parseInput, splitMcp } from '../shared/items/toolitem.ts';
import { type ChatEvent, getEvents } from './store.ts';

type Input = Record<string, unknown>;

export const sourceGuardOn = () => process.env.TASKDESK_SOURCE_GUARD === 'on';

const EMAIL = /[^\s<>"'`(),;:[\]{}|\\]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const emailsIn = (text: string): string[] => (text.match(EMAIL) ?? []).map((e) => e.toLowerCase());

/** The arguments that say who gets something: mail (to, cc, bcc, toRecipients), calendar (attendees), sharing
 *  (share_with), mail rules (forward, forwardTo). Not a mail's text, which may mention any address. */
const RECIPIENT_KEY = /^(?:to|cc|bcc|forward|forward_?to|share_?with|\w*recipients?|\w*attendees?|\w*invitees?)$/i;

/** The email addresses a call sends to or shares with. */
export function recipients(input: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, named: boolean) => {
    if (typeof v === 'string') {
      if (named) for (const e of emailsIn(v)) out.add(e);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, named);
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, named || RECIPIENT_KEY.test(k));
    }
  };
  walk(input, false);
  return [...out];
}

/** Dreamshift's own tools that can return other people's text (another chat, the Inbox through `api`). */
const OWN_READERS = new Set(['api', 'read_chat', 'read_history', 'project_chats']);

/** Can this call bring in text other people wrote? A subagent's own calls are not in the chat, so starting one counts. */
function readsOutside(name: string, input: Input): boolean {
  if (/^(?:WebFetch|WebSearch|Agent|Task)$/.test(name)) return true;
  if (name === 'Bash') return /https?:\/\/|\b(?:curl|wget|gh)\s/.test(String(input.command ?? ''));
  const mcp = splitMcp(name);
  return !!mcp && (mcp.server !== 'taskdesk' || OWN_READERS.has(mcp.tool));
}

const objectOf = (v: unknown): Input => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Input) : {});

/** The tool a call really runs: the connector's own behind `connectors.call_tool`. */
const targetOf = (tool: string, input: Input): { tool: string; input: Input } => unwrapCallTool(tool, input) ?? { tool, input };

/** The option an agent puts on its card for one new recipient. The label is what the person sees, so only it counts. */
const APPROVE = /^Send to (\S+)$/;

/** The addresses the person named: in their own words, or by picking a "Send to <address>" option. Text an agent wrote
 *  (a card's question, an option's hidden `reply`, a next step) comes back in the person's message when they click, so
 *  it is taken out first; quoted lines too. */
export function namedByPerson(events: ChatEvent[]): Set<string> {
  const written: string[] = [];
  const approvals = new Map<string, string>();
  const collect = (v: unknown) => {
    if (typeof v === 'string') {
      if (v.includes('@')) written.push(v.trim());
    } else if (v && typeof v === 'object') {
      for (const x of Object.values(v)) collect(x);
    }
  };
  for (const ev of events) {
    if (ev.kind !== 'ask' && ev.kind !== 'done' && ev.kind !== 'stack') continue;
    collect(ev);
    if (ev.kind !== 'ask') continue;
    for (const o of ev.options) {
      const label = o.label.trim();
      const address = APPROVE.exec(label)?.[1].toLowerCase();
      if (address && emailsIn(address)[0] === address && (!o.reply || o.reply.trim() === label)) approvals.set(label, address);
    }
  }
  written.sort((a, b) => b.length - a.length);

  const named = new Set<string>();
  for (const ev of events) {
    if (ev.kind !== 'user' || ev.by !== 'person' || ev.relayed) continue;
    const picked = approvals.get(ev.text.split('\n', 1)[0].trim());
    if (picked) named.add(picked);
    let own = ev.text.replace(/^>.*$/gm, '');
    for (const w of written) own = own.replaceAll(w, ' ');
    for (const e of emailsIn(own)) named.add(e);
  }
  return named;
}

/** Why the source guard refuses this call, or null. */
export function sourceBlock(events: ChatEvent[], tool: string, input: Input): string | null {
  const call = targetOf(tool, input);
  if (!splitMcp(call.tool)) return null;
  const to = recipients(call.input);
  if (!to.length) return null;
  const outside = events.some((ev) => {
    if (ev.kind === 'user') return !!ev.relayed;
    if (ev.kind !== 'tool') return false;
    const past = targetOf(ev.name, objectOf(parseInput(ev.input)));
    // The call itself is in the chat already when its hook runs.
    return past.tool !== call.tool && readsOutside(past.tool, past.input);
  });
  if (!outside) return null;
  const named = namedByPerson(events);
  const unknown = to.filter((e) => !named.has(e));
  if (!unknown.length) return null;
  return `Blocked by Dreamshift (source guard): this chat read content from outside, and the person never named ${unknown.join(', ')}. If the task really needs it, ask with ask_user: say what you want to send and where the address comes from, with one option per address labelled exactly ${unknown.map((e) => `"Send to ${e}"`).join(', ')} and no \`reply\`. Do not send it another way.`;
}

/** The check for one chat's calls, or undefined while the guard is off. */
export function sourceCheck(taskId: string): ((tool: string, input: Input) => string | null) | undefined {
  return sourceGuardOn() ? (tool, input) => sourceBlock(getEvents(taskId), tool, input) : undefined;
}

/** The source guard for a Claude Code session (runner.ts `sessionHooks`). */
export function sourceHooks(taskId: string): HookCallbackMatcher[] {
  const check = sourceCheck(taskId);
  if (!check) return [];
  return [{
    hooks: [
      async (h) => {
        const { tool_name: tool, tool_input: input } = h as { tool_name?: string; tool_input?: unknown };
        const why = tool ? check(tool, objectOf(input)) : null;
        return why ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: why } } : {};
      },
    ],
  }];
}
