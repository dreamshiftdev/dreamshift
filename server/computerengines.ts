// Whether an engine with the `elsewhere` cap (Google Antigravity, ACP agents) is ready on the person's paired
// computer: its CLI is installed there and signed in (or the server supplies an API key for it), and the computer's
// Taskdesk service has the `mcp-relay` cap that computerAcp needs. Probed over the computer channel (execOnMac /
// spawnOnMac), cached per (person, computer, engine) and cleared whenever the computer connects (onMacReady).
// Placement (placement.ts / runner.ts) uses this so Antigravity and ACP tasks move to the computer automatically
// only when the computer can actually run them; otherwise they stay on the server with the existing "Stays on …" row.
import { ACP_SIGNED_OUT, agentSpec, type AcpAgentSpec } from './acpagents.ts';
import { Acp, NOT_SIGNED_IN, googleModels, parseModels, rejectPermission, type AcpChild } from './antigravity.ts';
import { can } from './engines.ts';
import { execOnMac, macStatus, onMacReady, spawnOnMac } from './macchannel.ts';
import { sq } from './places.ts';
import { agentKeyEnv, elsewhereProblem, engineOf, type Provider } from './providers.ts';

/** How long a positive or negative probe result is cached before re-checking (reconnecting always clears it). */
export const READY_TTL_MS = 10 * 60_000;
export const NOT_READY_TTL_MS = 2 * 60_000;
const PROBE_TIMEOUT_MS = 15_000;

type Entry = { ready: boolean; at: number };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<boolean>>();

onMacReady((person, macId) => clearComputerEngines(person, macId));

/** Clears cached readiness: all entries, one person's, or one person's specific computer. */
export function clearComputerEngines(person?: string | null, macId?: string) {
  if (person === undefined) {
    cache.clear();
    return;
  }
  const prefix = `${person ?? ''}:${macId ? `${macId}:` : ''}`;
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}

/** Stable cache key for one person + computer + engine (+ whether the server supplies an API key). */
function cacheKey(person: string | null, macId: string, p: Provider, hasKey: boolean): string {
  const engine = engineOf(p);
  const id = engine === 'acp' ? `acp:${p.agent ?? ''}` : engine;
  return `${person ?? ''}:${macId}:${id}:${hasKey ? 'key' : 'auth'}`;
}

/** Shell script run on the computer to check whether `agy` is installed and signed in. Pure, tested. */
export function agyProbeScript(hasKey: boolean): string {
  return [
    'bin=$(command -v agy 2>/dev/null)',
    'if [ -z "$bin" ]; then',
    '  for p in "$HOME/.local/bin/agy" /opt/homebrew/bin/agy /usr/local/bin/agy; do [ -x "$p" ] && bin="$p" && break; done',
    'fi',
    '[ -n "$bin" ] || { echo missing; exit 0; }',
    ...(hasKey ? ['echo ready; exit 0'] : ['"$bin" models </dev/null 2>&1']),
  ].join('\n');
}

/** Parses the output of `agyProbeScript`. Pure, tested. */
export function parseAgyProbe(out: string, code: number | null): boolean {
  if (code !== 0) return false;
  const trimmed = out.trim();
  if (trimmed === 'ready') return true;
  if (trimmed === 'missing') return false;
  if (NOT_SIGNED_IN.test(out)) return false;
  return googleModels(parseModels(out)).length > 0;
}

/** Shell script run on the computer to check whether an ACP agent's CLI is installed (and its `status` check when it has one). Pure, tested. */
export function acpProbeScript(spec: Pick<AcpAgentSpec, 'bin' | 'homeBins' | 'status' | 'env'>, hasKey: boolean): string {
  const extras = ['"$HOME/.local/bin"', ...(spec.homeBins ?? []).map((d) => `"$HOME"/${sq(d)}`), '/opt/homebrew/bin', '/usr/local/bin'];
  const envPrefix = Object.entries(spec.env ?? {})
    .map(([k, v]) => `${k}=${sq(v)} `)
    .join('');
  const lines = [
    `bin=$(command -v ${sq(spec.bin)} 2>/dev/null)`,
    'if [ -z "$bin" ]; then',
    `  for d in ${extras.join(' ')}; do [ -x "$d"/${sq(spec.bin)} ] && bin="$d"/${sq(spec.bin)} && break; done`,
    'fi',
    '[ -n "$bin" ] || { echo missing; exit 0; }',
  ];
  if (hasKey) {
    lines.push('echo ready; exit 0');
  } else if (spec.status?.length) {
    const args = spec.status.map(sq).join(' ');
    lines.push(`out=$(${envPrefix}"$bin" ${args} </dev/null 2>&1) && { echo status_ok; printf '%s\\n' "$out"; } || echo status_fail`);
  } else {
    lines.push('echo need_acp');
  }
  return lines.join('\n');
}

/** Parses the output of `acpProbeScript`. Pure, tested. */
export function parseAcpProbe(out: string, code: number | null): 'ready' | 'not_ready' | 'need_acp' {
  if (code !== 0) return 'not_ready';
  const lines = out.trim().split('\n');
  const first = lines[0]?.trim() ?? '';
  if (first === 'ready') return 'ready';
  if (first === 'need_acp') return 'need_acp';
  if (first === 'status_ok') return ACP_SIGNED_OUT.test(lines.slice(1).join('\n')) ? 'not_ready' : 'ready';
  return 'not_ready';
}

/** Short ACP initialize + session/new probe over the computer channel for agents without a `status` CLI check. */
async function probeAcpSessionOnMac(person: string | null, spec: AcpAgentSpec, cwd: string): Promise<boolean> {
  const child = spawnOnMac(person, { argv: [spec.bin, ...spec.args], cwd, env: spec.env, taskId: 'probe', label: `Check ${spec.label}`, kind: 'agent' });
  const acp = new Acp(child as unknown as AcpChild, () => {}, (m, p) => (m === 'session/request_permission' ? rejectPermission(p) : null), spec.label);
  const timer = setTimeout(() => {
    try {
      child.kill('SIGTERM');
    } catch {
      // already exited
    }
  }, PROBE_TIMEOUT_MS);
  try {
    await acp.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    await acp.request('session/new', { cwd, mcpServers: [] });
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (ACP_SIGNED_OUT.test(msg)) return false;
    return false;
  } finally {
    clearTimeout(timer);
    try {
      child.kill('SIGTERM');
    } catch {
      // already exited
    }
  }
}

/** Synchronous cache lookup for `fitsPlace` (returns null when not cached or expired). */
export function cachedComputerEngineReady(person: string | null, p: Provider, now = Date.now()): boolean | null {
  const engine = engineOf(p);
  if (engine === 'claude') return !elsewhereProblem(p, '', '');
  if (!can(engine, 'elsewhere') || elsewhereProblem(p, '', '')) return false;
  const st = macStatus(person);
  const macId = st.paired?.id;
  if (!macId) return false;
  const hasKey = !!agentKeyEnv(p, person);
  const hit = cache.get(cacheKey(person, macId, p, hasKey));
  if (!hit) return null;
  const ttl = hit.ready ? READY_TTL_MS : NOT_READY_TTL_MS;
  return now - hit.at < ttl ? hit.ready : null;
}

/**
 * Checks whether `p` is installed and signed in on `person`'s connected computer (cached, coalesced, re-checked on
 * reconnect). Claude Code engines need no probe here (they use the server's setup via portableSession).
 */
export async function computerEngineReady(person: string | null, p: Provider): Promise<boolean> {
  const engine = engineOf(p);
  if (engine === 'claude') return !elsewhereProblem(p, '', '');
  if (!can(engine, 'elsewhere') || elsewhereProblem(p, '', '')) return false;
  const st = macStatus(person);
  if (!st.online || !st.info?.caps.includes('mcp-relay') || !st.info.port) return false;
  const macId = st.paired?.id ?? '';
  const hasKey = !!agentKeyEnv(p, person);
  const key = cacheKey(person, macId, p, hasKey);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.ready ? READY_TTL_MS : NOT_READY_TTL_MS)) return hit.ready;
  const pending = inflight.get(key);
  if (pending) return pending;
  const cwd = st.info.home ?? '/';
  const run = (async (): Promise<boolean> => {
    try {
      if (engine === 'antigravity') {
        const r = await execOnMac(person, { script: agyProbeScript(hasKey), cwd, taskId: 'probe', label: 'Check Antigravity CLI', timeoutMs: PROBE_TIMEOUT_MS });
        return parseAgyProbe(r.out.toString(), r.code);
      }
      if (engine === 'acp') {
        const spec = agentSpec(p.agent);
        if (!spec) return false;
        const r = await execOnMac(person, { script: acpProbeScript(spec, hasKey), cwd, taskId: 'probe', label: `Check ${spec.label} CLI`, timeoutMs: PROBE_TIMEOUT_MS });
        const parsed = parseAcpProbe(r.out.toString(), r.code);
        if (parsed === 'ready') return true;
        if (parsed === 'not_ready') return false;
        return await probeAcpSessionOnMac(person, spec, cwd);
      }
      return false;
    } catch {
      return false;
    }
  })()
    .then((ready) => {
      cache.set(key, { ready, at: Date.now() });
      return ready;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}
