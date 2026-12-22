type Page = { result?: unknown; error?: unknown } | null;
/** All pages of a tools/list as one answer without a cursor; `whole` false: a page failed, do not keep it. */
export function allTools<T extends Page>(ask: (cursor?: string) => Promise<T>): Promise<{ answer: T; whole: boolean }>;
