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

/** Ids of the tunnel's own calls to the Mac's Chrome (detaching a hidden extension): their answers are not passed on. */
const MAC_OWN_ID = 2_000_000_000;
let macOwnId = MAC_OWN_ID;
/**
 * One Chrome→agent message on the tunnel: an auto-attach to an extension's worker or page is detached again (`detach`,
 * sent to Chrome) and never shown, nor its detach event (`hidden` holds those sessions), nor the answers to the
 * tunnel's own calls. `pass` false keeps it from the agent.
 */
export function macHideExtension(raw: string, hidden: Set<string>): { pass: boolean; detach?: string } {
  let m: { id?: unknown; method?: unknown; params?: { sessionId?: unknown; targetInfo?: { url?: unknown } }; sessionId?: unknown };
  try {
    m = JSON.parse(raw);
  } catch {
    return { pass: true };
  }
  if (typeof m?.id === 'number' && m.id >= MAC_OWN_ID) return { pass: false };
  const sid = m?.params?.sessionId;
  if (m?.method === 'Target.attachedToTarget' && typeof sid === 'string' && extensionTarget(m.params?.targetInfo?.url)) {
    hidden.add(sid);
    if (macOwnId >= Number.MAX_SAFE_INTEGER) macOwnId = MAC_OWN_ID;
    return { pass: false, detach: JSON.stringify({ id: macOwnId++, method: 'Target.detachFromTarget', params: { sessionId: sid }, ...(m.sessionId !== undefined ? { sessionId: m.sessionId } : {}) }) };
  }
  if (m?.method === 'Target.detachedFromTarget' && typeof sid === 'string' && hidden.delete(sid)) return { pass: false };
  return { pass: true };
}
