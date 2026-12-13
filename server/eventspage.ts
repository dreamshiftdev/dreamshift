// Pagination and delta catch-up for GET /api/tasks/:id/events (web and phone listener).
// Long tasks accumulate hundreds of tool calls and diffs; slicing on the server lets clients load a tail window on
// open, walk backward on scroll (?before=<id>&limit=N), and catch up after reconnect (?after=<id>) without downloading
// the full history. Callers that send no pagination query parameters keep receiving the full array unchanged.
// Pure, zero-I/O helper tested in eventspage.test.ts.

export const EVENTS_DEFAULT_LIMIT = 100;
export const EVENTS_MAX_LIMIT = 500;

export type EventsQuery =
  | { paged: false }
  | { paged: true; limit?: number; before?: string; after?: string }
  | { error: string };

export type EventsPage<T> = {
  events: T[];
  /** True when more visible events exist in the requested direction (older for tail/before or reset fallback, newer for after). Check `reset` before interpreting `hasMore` on an `after` query. */
  hasMore: boolean;
  /** Event ID to pass as ?before=<id> to load the next older page, or null when none (or in forward delta mode). */
  nextBefore: string | null;
  /** Event ID to pass as ?after=<id> when forward delta results were capped (hasMore: true), else null. */
  nextAfter: string | null;
  /** ID of the newest visible event in the task (or null if empty), for ?after=<id>. */
  lastEventId: string | null;
  /** Total count of currently visible events in the task. */
  total: number;
  /** Monotonic in-place patch count (eventPatches) so clients can detect edits to older events. */
  patches: number;
  /** True only when ?before=<id> or ?after=<id> was not found (e.g. rewound/hidden), signaling a local buffer reset. */
  reset?: true;
};

function clampLimit(raw: unknown, fallback = EVENTS_DEFAULT_LIMIT): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  const asked = Number.isFinite(n) ? Math.floor(n) : NaN;
  return asked > 0 ? Math.min(EVENTS_MAX_LIMIT, asked) : fallback;
}

/**
 * Parses ?limit, ?before and ?after from a GET /api/tasks/:id/events URL.
 * When none of those three query parameters are present, returns `{ paged: false }` so the route serves the legacy
 * full array. Combining both `before` and `after` returns an error (400).
 */
export function parseEventsQuery(url: URL): EventsQuery {
  const hasLimit = url.searchParams.has('limit');
  const hasBefore = url.searchParams.has('before');
  const hasAfter = url.searchParams.has('after');
  if (!hasLimit && !hasBefore && !hasAfter) return { paged: false };

  const before = (url.searchParams.get('before') ?? '').trim() || undefined;
  const after = (url.searchParams.get('after') ?? '').trim() || undefined;
  if (before && after) return { error: 'Use either before or after, not both.' };

  const limit = hasLimit ? clampLimit(url.searchParams.get('limit'), EVENTS_DEFAULT_LIMIT) : undefined;
  return {
    paged: true,
    ...(limit !== undefined ? { limit } : {}),
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
  };
}

/** Cache key for jsonCachedBy: separates web vs phone and normalized pagination parameters unambiguously. */
export function eventsCacheKey(scope: 'web' | 'phone', taskId: string, query: Exclude<EventsQuery, { error: string }>): string {
  if (!query.paged) return JSON.stringify(['events', scope, taskId]);
  return JSON.stringify(['events', scope, taskId, query.limit ?? null, query.before ?? null, query.after ?? null]);
}

/**
 * Whether a query should use the shared eventsRev-keyed `jsonCachedBy` map (true only for bounded default-limit tail
 * polls; false for legacy full histories so multi-MB chats never stay resident outside EVENTS_BUDGET, and false for
 * cursor queries or custom limits so arbitrary query params cannot churn the 500-entry map).
 */
export function useSharedEventsCache(query: Exclude<EventsQuery, { error: string }>): boolean {
  if (!query.paged) return false;
  if (query.before || query.after) return false;
  return query.limit === undefined || query.limit === EVENTS_DEFAULT_LIMIT;
}

/**
 * Slices a task's visible events into a tail page, backward cursor page, or forward delta page:
 * - Tail (`limit` only): latest `limit` events (default 100, max 500).
 * - Backward (`before=<id>`): up to `limit` events strictly before `<id>`. If `<id>` is missing (rewound/hidden),
 *   falls back to the latest tail page with `reset: true`.
 * - Forward delta (`after=<id>`): events strictly after `<id>`, capped at explicit `limit` (or `EVENTS_MAX_LIMIT` when
 *   `limit` is omitted); `hasMore` is true when more newer events remain beyond the cap. If `<id>` is missing
 *   (rewound/hidden), falls back to the latest tail page with `reset: true`.
 */
export function paginateEvents<T extends { id: string }>(
  all: readonly T[],
  query: { limit?: number; before?: string; after?: string },
  patches = 0,
): EventsPage<T> {
  const total = all.length;
  const lastEventId = total > 0 ? all[total - 1].id : null;

  const tailPage = (lim: number, reset?: true): EventsPage<T> => {
    const start = Math.max(0, total - lim);
    const slice = all.slice(start);
    const hasMore = start > 0;
    const nextBefore = hasMore && slice.length > 0 ? slice[0].id : null;
    return { events: slice, hasMore, nextBefore, nextAfter: null, lastEventId, total, patches, ...(reset ? { reset: true } : {}) };
  };

  if (query.before) {
    const lim = clampLimit(query.limit, EVENTS_DEFAULT_LIMIT);
    const idx = all.findIndex((e) => e.id === query.before);
    if (idx === -1) return tailPage(lim, true);
    if (idx === 0) return { events: [], hasMore: false, nextBefore: null, nextAfter: null, lastEventId, total, patches };
    const start = Math.max(0, idx - lim);
    const slice = all.slice(start, idx);
    const hasMore = start > 0;
    const nextBefore = hasMore && slice.length > 0 ? slice[0].id : null;
    return { events: slice, hasMore, nextBefore, nextAfter: null, lastEventId, total, patches };
  }

  if (query.after) {
    const idx = all.findIndex((e) => e.id === query.after);
    if (idx === -1) return tailPage(clampLimit(query.limit, EVENTS_DEFAULT_LIMIT), true);
    const cap = query.limit !== undefined ? clampLimit(query.limit, EVENTS_DEFAULT_LIMIT) : EVENTS_MAX_LIMIT;
    const newer = all.slice(idx + 1);
    const slice = newer.slice(0, cap);
    const hasMore = newer.length > cap;
    const nextAfter = hasMore && slice.length > 0 ? slice[slice.length - 1].id : null;
    return { events: slice, hasMore, nextBefore: null, nextAfter, lastEventId, total, patches };
  }

  return tailPage(clampLimit(query.limit, EVENTS_DEFAULT_LIMIT));
}
