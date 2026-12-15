// The rules for agents in the person's own Chrome on the Mac (`browser_mac`): the same as in the server browser
// (agentRule in cdpmux.ts: no file:, chrome: or extension pages, no download folder of their own, no Browser.close,
// Extensions.* or DevTools window), and no local files at all: a path in a file input or a drop names a file on the
// person's Mac, which the agent on the server never sees, so none goes through (the server browser checks and copies
// its own files instead, stageFile). Then macFocusFilter: never take the person's focus. Used on both ways to that
// Chrome: the SSH tunnel (attachMac in browser.ts) and the Chrome extension (chromebridge.ts). Pure, tested in
// macrules.test.ts.

import { agentRule, extensionTarget, uploadFiles } from './cdpmux.ts';
import { macFocusFilter } from './macfocus.ts';

/** What to do with one agent→Chrome message: send `forward` on to Chrome, or answer the agent with `reply`. */
export function macAgentFilter(raw: string): { forward?: string; reply?: string } {
  let m: { id?: unknown; method?: unknown; params?: unknown; sessionId?: unknown };
  try {
    m = JSON.parse(raw);
  } catch {
    return macFocusFilter(raw);
  }
  if (!m || typeof m.method !== 'string') return macFocusFilter(raw);
  const params = m.params && typeof m.params === 'object' ? (m.params as Record<string, unknown>) : undefined;
  const to = m.sessionId !== undefined ? { sessionId: m.sessionId } : {};
  const rule = agentRule(m.method, params);
  if (!rule && uploadFiles(m.method, params)) {
    return m.id === undefined ? {} : { reply: JSON.stringify({ id: m.id, error: { code: -32000, message: `${m.method}: an agent cannot upload files from the Mac. Upload it in the server browser, or ask the person to.` }, ...to }) };
  }
  if (!rule) return macFocusFilter(raw);
  if (m.id === undefined) return {};
  return { reply: JSON.stringify({ id: m.id, ...('error' in rule ? { error: { code: -32000, message: rule.error } } : { result: rule.result }), ...to }) };
}

/** Ids of the tunnel's own calls to the Mac's Chrome (detaching an agent from an extension): their answers stay here. */
const MAC_OWN_ID = 2_000_000_000;

type Msg = { id?: unknown; method?: unknown; params?: Record<string, any>; result?: Record<string, any>; error?: unknown; sessionId?: unknown };
const parse = (raw: string): Msg | null => {
  try {
    const m = JSON.parse(raw);
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
};
const refusal = (m: Msg, message: string) => JSON.stringify({ id: m.id, error: { code: -32000, message }, ...(m.sessionId !== undefined ? { sessionId: m.sessionId } : {}) });

/**
 * An agent's SSH tunnel to the Mac's Chrome (attachMac in browser.ts) never holds a session on an extension's worker or
 * page: those carry the extension's chrome.* powers (a password manager's vault, an extension with the debugger
 * permission). The tunnel's watcher connection (target discovery) reports every target's url (`fromWatch`); an attach
 * is checked first (`fromAgent` returns `check`, the caller asks the watcher, `checked` decides); an auto-attach to
 * one is detached again unseen (`fromChrome`); a tab that turns into an extension's page loses the agent's sessions on
 * it (`fromWatch` returns the detach calls) and every later call on them is refused. Tested in macrules.test.ts.
 */
export class MacTunnelGuard {
  /** targetId → url (the watcher's discovery, and each check). */
  readonly urls = new Map<string, string>();
  /** The agent's session → its target. */
  private readonly sessions = new Map<string, string>();
  /** The agent's attach calls in flight: request id → target. */
  private readonly attaching = new Map<unknown, string>();
  /** Sessions detached by the tunnel: their detach event stays here. */
  private readonly hidden = new Set<string>();
  private nextOwn = MAC_OWN_ID;

  private detach(sessionId: string, parent?: unknown): string {
    this.hidden.add(sessionId);
    this.sessions.delete(sessionId);
    if (this.nextOwn >= Number.MAX_SAFE_INTEGER) this.nextOwn = MAC_OWN_ID;
    return JSON.stringify({ id: this.nextOwn++, method: 'Target.detachFromTarget', params: { sessionId }, ...(parent !== undefined ? { sessionId: parent } : {}) });
  }

  /** One agent→Chrome message macAgentFilter let through: `forward` it, `reply` to the agent, or `check` this target first. */
  fromAgent(raw: string): { forward?: string; reply?: string; check?: string } {
    const m = parse(raw);
    if (!m || typeof m.method !== 'string') return { forward: raw };
    if (typeof m.sessionId === 'string') {
      const t = this.sessions.get(m.sessionId);
      if (this.hidden.has(m.sessionId) || (t && extensionTarget(this.urls.get(t)))) return { reply: refusal(m, 'This tab shows an extension now: it is not open to agents.') };
    }
    if (m.method === 'Target.attachToTarget' && typeof m.params?.targetId === 'string') {
      if (m.id !== undefined) this.attaching.set(m.id, m.params.targetId);
      return { forward: raw, check: m.params.targetId };
    }
    return { forward: raw };
  }

  /** The watcher's answer for a checked attach (the target's url, or null when Chrome does not know it). */
  checked(raw: string, url: string | null): { forward?: string; reply?: string } {
    const m = parse(raw) ?? {};
    if (url === null || extensionTarget(url)) {
      this.attaching.delete(m.id);
      return { reply: refusal(m, url === null ? 'Target.attachToTarget: no such target.' : 'Target.attachToTarget: an extension is not open to agents here.') };
    }
    return { forward: raw };
  }

  /** One Chrome→agent message: `pass` it on or not, and `detach` to send to Chrome. */
  fromChrome(raw: string): { pass: boolean; detach?: string } {
    const m = parse(raw);
    if (!m) return { pass: true };
    if (typeof m.id === 'number' && m.id >= MAC_OWN_ID) return { pass: false };
    if (m.id !== undefined && this.attaching.has(m.id)) {
      const t = this.attaching.get(m.id)!;
      this.attaching.delete(m.id);
      if (typeof m.result?.sessionId === 'string') this.sessions.set(m.result.sessionId, t);
      return { pass: true };
    }
    const sid = m.params?.sessionId;
    if (m.method === 'Target.attachedToTarget' && typeof sid === 'string') {
      const info = m.params?.targetInfo ?? {};
      if (extensionTarget(info.url)) return { pass: false, detach: this.detach(sid, m.sessionId) };
      if (typeof info.targetId === 'string') {
        this.sessions.set(sid, info.targetId);
        this.urls.set(info.targetId, String(info.url ?? ''));
      }
    }
    if (m.method === 'Target.detachedFromTarget' && typeof sid === 'string') {
      this.sessions.delete(sid);
      if (this.hidden.delete(sid)) return { pass: false };
    }
    return { pass: true };
  }

  /** One message of the watcher's target discovery: the detach calls for the agent's sessions on a tab that became an extension's page. */
  fromWatch(raw: string): string[] {
    const m = parse(raw);
    const info = m?.params?.targetInfo;
    if ((m?.method === 'Target.targetCreated' || m?.method === 'Target.targetInfoChanged') && typeof info?.targetId === 'string') {
      this.urls.set(info.targetId, String(info.url ?? ''));
      if (!extensionTarget(info.url)) return [];
      return [...this.sessions].filter(([, t]) => t === info.targetId).map(([sid]) => this.detach(sid));
    }
    if (m?.method === 'Target.targetDestroyed' && typeof m.params?.targetId === 'string') this.urls.delete(m.params.targetId);
    return [];
  }
}
