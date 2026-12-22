// Only names we know can appear in the service log. The CLI emits JSONL, so its runtime values
// (even event.type) need not match the SDK types. Never keep the event, text, errors or arguments.
import type { CodexTurnEvent } from './codexturn.ts';

const eventNames = new Set<string>([
  'thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'error',
  'item.started', 'item.updated', 'item.completed', 'agent_message.delta', 'reasoning.delta', 'user_message.started',
]);

type Transport = 'sdk' | 'app-server';

// The CLI's JSONL is not checked against the SDK types: an event can be null, lack its item or error, or carry a
// non-string field. Read every field defensively, so a malformed event never throws a TypeError (#5555).
const field = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined);
const typeOf = (e: unknown): string | undefined => {
  const t = field(e, 'type');
  return typeof t === 'string' ? t : undefined;
};
/** The text of an `item.completed` agent message, or undefined for any other or malformed item. */
const agentText = (e: unknown): string | undefined => {
  const item = field(e, 'item');
  const text = field(item, 'text');
  return field(item, 'type') === 'agent_message' && typeof text === 'string' ? text : undefined;
};
const messageOf = (v: unknown): string | undefined => {
  const m = field(v, 'message');
  return typeof m === 'string' && m ? m : undefined;
};

type Attempt = {
  transport: Transport;
  runStartedMs: number;
  firstEventMs?: number;
  firstMessageMs?: number;
  turnCompletedMs?: number;
  lastEventMs?: number;
  lastEvent?: string;
};

/** One judge call. All offsets are milliseconds from the start of model selection. */
export function codexJudgeTiming() {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let modelReadyMs: number | undefined;
  let run: Attempt | undefined;

  return {
    modelReady() {
      modelReadyMs = elapsed();
    },
    // An unavailable app-server can fall back to exec. Drop its events before preparing the fallback.
    starting(transport?: Transport) {
      run = transport ? { transport, runStartedMs: elapsed() } : undefined;
    },
    observe(e: CodexTurnEvent) {
      if (!run) return;
      const ms = elapsed();
      run.firstEventMs ??= ms;
      run.lastEventMs = ms;
      const type = typeOf(e);
      run.lastEvent = type && eventNames.has(type) ? type : 'unknown';
      if (type === 'item.completed' && agentText(e) !== undefined) run.firstMessageMs ??= ms;
      if (type === 'turn.started') run.turnCompletedMs = undefined;
      if (type === 'turn.completed') run.turnCompletedMs = ms;
    },
    snapshot() {
      const stage = modelReadyMs === undefined ? 'model_lookup'
        : !run ? 'setup'
        : run.firstEventMs === undefined ? 'waiting_for_event'
        : run.turnCompletedMs === undefined ? 'turn' : 'after_turn';
      return { stage, elapsedMs: elapsed(), modelReadyMs, ...run };
    },
  };
}

export type CodexJudgeTiming = ReturnType<typeof codexJudgeTiming>;

/** Preserve Thread.run's final response and failure handling. A turn.completed event can
 * precede CLI exit, so keep consuming the stream until the SDK actually returns. */
export async function codexOneShotText(events: AsyncIterable<CodexTurnEvent>, path: Transport, timing?: CodexJudgeTiming): Promise<string> {
  let text = '';
  for await (const e of events) {
    timing?.observe(e);
    const type = typeOf(e);
    if (type === 'turn.started' && path === 'sdk') text = '';
    if (type === 'item.completed') text = agentText(e) ?? text;
    if (type === 'turn.failed') throw new Error(messageOf(field(e, 'error')) ?? 'Codex turn failed');
    // Exec can emit a recoverable error before a successful retry. The app-server treats it as fatal.
    if (type === 'error' && path === 'app-server') throw new Error(messageOf(e) ?? 'Codex reported an error');
  }
  return text;
}
